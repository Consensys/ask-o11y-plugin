package agent

import (
	"consensys-asko11y-app/pkg/mcp"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	mcpsdk "github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/grafana/grafana-plugin-sdk-go/backend/log"
)

// gateDashboardBefore is the dashboard the model sends: two panels and one
// template variable.
const gateDashboardBefore = `{
  "uid": "gate-dash",
  "title": "Gate test",
  "panels": [
    {"id": 1, "title": "Requests", "gridPos": {"x": 0, "y": 0, "w": 12, "h": 8}},
    {"id": 2, "title": "Errors", "gridPos": {"x": 12, "y": 0, "w": 12, "h": 8}}
  ],
  "templating": {"list": [{"name": "instance"}]}
}`

// gateDashboardAfter is what the server holds after the write. A test swaps in
// a variant with fewer panels to simulate a write that drops one.
const gateDashboardAfter = gateDashboardBefore

// gateLLMCapture records every main-model request so a test can read the tool
// result content the model actually received.
type gateLLMCapture struct {
	mu       sync.Mutex
	requests [][]Message
}

func (c *gateLLMCapture) add(messages []Message) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.requests = append(c.requests, messages)
}

func (c *gateLLMCapture) last() []Message {
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(c.requests) == 0 {
		return nil
	}
	return c.requests[len(c.requests)-1]
}

// runGateWrite runs one agent loop whose only tool call is an update_dashboard
// write, with a fake Grafana MCP server behind it. It returns the tool result
// content the model saw on the follow-up request, and all run events.
func runGateWrite(t *testing.T, after string) (string, []SSEEvent) {
	t.Helper()
	return runGateWriteWithArgs(t, after, `{"dashboard":`+gateDashboardBefore+`}`)
}

// runGateWriteWithArgs is runGateWrite with explicit write arguments, so a test
// can exercise a write shape other than a full dashboard object.
func runGateWriteWithArgs(t *testing.T, after, writeArgs string) (string, []SSEEvent) {
	t.Helper()

	var mu sync.Mutex
	stored := after

	srv := mcpsdk.NewServer(&mcpsdk.Implementation{Name: "fake", Version: "1.0.0"}, nil)
	srv.AddTool(&mcpsdk.Tool{Name: "update_dashboard", InputSchema: map[string]any{"type": "object"}}, func(ctx context.Context, request *mcpsdk.CallToolRequest) (*mcpsdk.CallToolResult, error) {
		return sdkToolResult(`{"success": true}`, false), nil
	})
	srv.AddTool(&mcpsdk.Tool{Name: "get_dashboard_by_uid", InputSchema: map[string]any{"type": "object"}}, func(ctx context.Context, request *mcpsdk.CallToolRequest) (*mcpsdk.CallToolResult, error) {
		mu.Lock()
		body := stored
		mu.Unlock()
		return sdkToolResult(body, false), nil
	})
	mcpServer := httptest.NewServer(mcpsdk.NewStreamableHTTPHandler(func(*http.Request) *mcpsdk.Server { return srv }, nil))
	t.Cleanup(mcpServer.Close)

	capture := &gateLLMCapture{}
	responses := []ChatCompletionResponse{
		{
			ID: "write",
			Choices: []Choice{{
				Message: Message{Role: "assistant", ToolCalls: []ToolCall{{
					ID:       "call-1",
					Type:     "function",
					Function: FunctionCall{Name: "fake_update_dashboard", Arguments: writeArgs},
				}}},
				FinishReason: "tool_calls",
			}},
		},
		{
			ID: "finish",
			Choices: []Choice{{
				Message:      Message{Role: "assistant", Content: "Dashboard saved."},
				FinishReason: "stop",
			}},
		},
	}
	var callIdx int
	var callMu sync.Mutex
	llmServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var parsed ChatCompletionRequest
		if err := json.NewDecoder(r.Body).Decode(&parsed); err != nil {
			t.Errorf("decode LLM request: %v", err)
			return
		}
		if parsed.Model == "base" {
			respondAsStream(w, ChatCompletionResponse{
				ID:      "summary",
				Choices: []Choice{{Message: Message{Role: "assistant", Content: "summary"}, FinishReason: "stop"}},
			})
			return
		}
		capture.add(parsed.Messages)
		callMu.Lock()
		idx := callIdx
		callIdx++
		callMu.Unlock()
		if idx >= len(responses) {
			t.Errorf("unexpected LLM call #%d", idx+1)
			return
		}
		respondAsStream(w, responses[idx])
	}))
	t.Cleanup(llmServer.Close)

	loop := NewAgentLoop(NewLLMClient(log.DefaultLogger, llmServer.Client()), mcp.NewProxy(context.Background(), log.DefaultLogger), log.DefaultLogger)
	if err := loop.mcpProxy.UpdateConfig([]mcp.ServerConfig{{
		ID: "fake", Name: "fake", URL: mcpServer.URL, Type: "streamable-http", Enabled: true,
	}}); err != nil {
		t.Fatalf("UpdateConfig: %v", err)
	}

	eventCh := make(chan SSEEvent, 64)
	req := LoopRequest{
		Messages:      []Message{{Role: "user", Content: "add a panel"}},
		Model:         "large",
		GrafanaURL:    llmServer.URL,
		AuthToken:     "test-token",
		UserRole:      "Admin",
		OrgID:         "1",
		MaxIterations: 3,
	}
	go loop.Run(context.Background(), req, eventCh)
	events := collectEvents(eventCh)

	var toolContent string
	for _, message := range capture.last() {
		if message.Role == "tool" && message.ToolCallID == "call-1" {
			toolContent = message.Content
		}
	}
	return toolContent, events
}

func runSawDone(t *testing.T, events []SSEEvent) {
	t.Helper()
	for _, event := range events {
		if event.Type == "done" {
			return
		}
		if event.Type == "error" {
			t.Fatalf("run failed: %+v", event.Data)
		}
	}
	t.Fatalf("run never reached a done event: %+v", events)
}

// TestDashboardGateReportsPatchWritesUnverified: a patch write carries
// operations and no dashboard object, so the gate cannot know the expected
// result. It must report that instead of a vacuous Verified.
func TestDashboardGateReportsPatchWritesUnverified(t *testing.T) {
	content, events := runGateWriteWithArgs(t, gateDashboardAfter, `{"uid":"gate-dash","operations":[{"op":"remove","path":"/panels/1"}]}`)

	if !strings.Contains(content, "Unverified:") {
		t.Fatalf("tool result %q does not contain an Unverified verdict", content)
	}
	if !strings.Contains(content, "patch write") {
		t.Fatalf("tool result %q does not say the write is a patch", content)
	}
	if strings.Contains(content, "Verified: read back") {
		t.Fatalf("tool result %q reports a false Verified", content)
	}
	runSawDone(t, events)
}

// TestDashboardGateRejectsArgumentsWithoutADashboard: a write with a uid and no
// dashboard object is not comparable, so it is unverified rather than verified
// over zero panels.
func TestDashboardGateRejectsArgumentsWithoutADashboard(t *testing.T) {
	content, events := runGateWriteWithArgs(t, gateDashboardAfter, `{"uid":"gate-dash"}`)

	if !strings.Contains(content, "Unverified:") {
		t.Fatalf("tool result %q does not contain an Unverified verdict", content)
	}
	if !strings.Contains(content, "no dashboard object") {
		t.Fatalf("tool result %q does not name the missing dashboard object", content)
	}
	runSawDone(t, events)
}

// TestDashboardGateKeepsEveryPanel: a write that leaves every panel in place is
// reported as verified, on the tool result the model sees.
func TestDashboardGateKeepsEveryPanel(t *testing.T) {
	content, events := runGateWrite(t, gateDashboardAfter)

	const want = "Verified: read back 2 panels and 1 variables; all present."
	if !strings.Contains(content, want) {
		t.Fatalf("tool result %q does not contain %q", content, want)
	}
	runSawDone(t, events)
}

// TestDashboardGateDropsAPanel: a write that drops a panel is reported as
// unverified, and the run still finishes normally.
func TestDashboardGateDropsAPanel(t *testing.T) {
	dropped := `{
  "uid": "gate-dash",
  "title": "Gate test",
  "panels": [
    {"id": 1, "title": "Requests", "gridPos": {"x": 0, "y": 0, "w": 12, "h": 8}}
  ],
  "templating": {"list": [{"name": "instance"}]}
}`
	content, events := runGateWrite(t, dropped)

	if !strings.Contains(content, "Unverified:") {
		t.Fatalf("tool result %q does not contain an Unverified verdict", content)
	}
	if !strings.Contains(content, `panel "Errors" is missing from the readback`) {
		t.Fatalf("tool result %q does not name the dropped panel", content)
	}
	runSawDone(t, events)
}
