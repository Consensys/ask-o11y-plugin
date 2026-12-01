package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/grafana/grafana-plugin-sdk-go/backend/log"
	mcpsdk "github.com/modelcontextprotocol/go-sdk/mcp"

	"consensys-asko11y-app/pkg/mcp"
)

func TestArtifactStorePutGetPurge(t *testing.T) {
	store := NewArtifactStore(64 << 20)

	art, err := store.Put("grafana_query_loki_logs", []byte(`{"a":1}`), 3)
	if err != nil {
		t.Fatalf("Put: %v", err)
	}
	if art.ID != "a1" {
		t.Errorf("expected first id a1, got %q", art.ID)
	}
	if art.Bytes != 7 || art.Rows != 3 {
		t.Errorf("unexpected artifact metadata: %+v", art)
	}

	got, ok := store.Get("a1")
	if !ok {
		t.Fatal("Get(a1) = not found after Put")
	}
	if string(got.Raw) != `{"a":1}` || got.Tool != "grafana_query_loki_logs" || got.Rows != 3 {
		t.Errorf("Get returned %+v", got)
	}

	second, err := store.Put("grafana_query_loki_logs", []byte(`{"b":2}`), 1)
	if err != nil {
		t.Fatalf("second Put: %v", err)
	}
	if second.ID != "a2" {
		t.Errorf("expected second id a2, got %q", second.ID)
	}

	store.Purge()
	if _, ok := store.Get("a1"); ok {
		t.Error("Get(a1) should fail after Purge")
	}
	if _, ok := store.Get("a2"); ok {
		t.Error("Get(a2) should fail after Purge")
	}

	// IDs stay monotonic across Purge, so a stale id can never resolve to a
	// different artifact.
	third, err := store.Put("t", []byte(`{}`), 0)
	if err != nil {
		t.Fatalf("Put after Purge: %v", err)
	}
	if third.ID != "a3" {
		t.Errorf("expected id a3 after Purge, got %q", third.ID)
	}
	if _, ok := store.Get("a1"); ok {
		t.Error("stale id a1 must not resolve after Purge")
	}
}

func TestArtifactStorePurgesOldestFirst(t *testing.T) {
	store := NewArtifactStore(150)

	if _, err := store.Put("t", make([]byte, 100), 0); err != nil {
		t.Fatalf("first Put: %v", err)
	}
	if _, err := store.Put("t", make([]byte, 100), 0); err != nil {
		t.Fatalf("second Put: %v", err)
	}

	if _, ok := store.Get("a1"); ok {
		t.Error("oldest artifact should be purged when the budget is exceeded")
	}
	if _, ok := store.Get("a2"); !ok {
		t.Error("newest artifact must survive the purge")
	}
}

func TestArtifactStoreRejectsOversizedArtifact(t *testing.T) {
	store := NewArtifactStore(defaultArtifactStoreBytes)
	if _, err := store.Put("t", make([]byte, maxArtifactBytes+1), 0); err == nil {
		t.Fatal("expected an error for an artifact larger than maxArtifactBytes")
	}
	if _, ok := store.Get("a1"); ok {
		t.Error("a rejected artifact must not be stored")
	}
}

// bigLogArray renders n log rows as a top-level JSON array, the shape Loki and
// Prometheus query tools return. 1200 rows is about 60 KB.
func bigLogArray(n int) string {
	var b strings.Builder
	b.WriteByte('[')
	for i := 0; i < n; i++ {
		if i > 0 {
			b.WriteByte(',')
		}
		fmt.Fprintf(&b, `{"ts":1733112000,"level":"error","app":"checkout","line":%d}`, i)
	}
	b.WriteByte(']')
	return b.String()
}

// TestLargeToolResultBecomesArtifact runs the whole loop against a fake MCP
// tool that returns a 60 KB result and inspects what the model actually saw on
// the next iteration: an aN id, a row-count preview and the notice, all far
// smaller than the raw result.
func TestLargeToolResultBecomesArtifact(t *testing.T) {
	raw := bigLogArray(1200)
	if len(raw) < 60_000 {
		t.Fatalf("fixture too small: %d bytes", len(raw))
	}

	var mu sync.Mutex
	var toolContents []string
	mainCalls := 0

	llmServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		var parsed ChatCompletionRequest
		if err := json.Unmarshal(body, &parsed); err != nil {
			t.Errorf("failed to decode LLM request: %v", err)
			return
		}
		// Background eviction-summary calls must not consume the sequence.
		if parsed.Model == "base" {
			respondAsStream(w, ChatCompletionResponse{
				ID:      "summary",
				Choices: []Choice{{Message: Message{Role: "assistant", Content: "summary"}, FinishReason: "stop"}},
			})
			return
		}

		mu.Lock()
		mainCalls++
		call := mainCalls
		for _, m := range parsed.Messages {
			if m.Role == "tool" && m.ToolCallID == "tc_1" {
				toolContents = append(toolContents, m.Content)
			}
		}
		mu.Unlock()

		if call == 1 {
			respondAsStream(w, toolCallBatchResponse("1", []ToolCall{toolCall("tc_1", "fake_biglogs", `{}`)}))
			return
		}
		respondAsStream(w, textOnlyResponse("2", "done"))
	}))
	defer llmServer.Close()

	llmClient := NewLLMClient(log.DefaultLogger, &http.Client{Timeout: llmTimeout})
	loop := NewAgentLoop(llmClient, mcp.NewProxy(context.Background(), log.DefaultLogger), log.DefaultLogger)
	setupFakeMCP(t, loop, func(srv *mcpsdk.Server) {
		srv.AddTool(&mcpsdk.Tool{Name: "biglogs", InputSchema: map[string]any{"type": "object"}},
			func(ctx context.Context, req *mcpsdk.CallToolRequest) (*mcpsdk.CallToolResult, error) {
				return sdkToolResult(raw, false), nil
			})
	})

	eventCh := make(chan SSEEvent, 64)
	req := LoopRequest{
		Messages:      []Message{{Role: "user", Content: "fetch logs"}},
		SystemPrompt:  "sys",
		MaxIterations: 3,
		GrafanaURL:    llmServer.URL,
		AuthToken:     "test-token",
		UserRole:      "Admin",
		OrgID:         "1",
	}
	go loop.Run(context.Background(), req, eventCh)
	collectEvents(eventCh)

	mu.Lock()
	defer mu.Unlock()
	if len(toolContents) == 0 {
		t.Fatal("no tool message reached the model")
	}
	content := toolContents[len(toolContents)-1]

	if !strings.HasPrefix(content, "[evidence id: e1]\n") {
		t.Fatalf("evidence header must stay first, got %q", firstLine(content))
	}
	if !strings.Contains(content, "[artifact: a1] tool=fake_biglogs bytes=") {
		t.Fatalf("missing artifact header: %q", firstLine(content))
	}
	if !strings.Contains(content, fmt.Sprintf("rows=%d", 1200)) {
		t.Fatalf("missing row count in artifact header: %q", firstLine(content))
	}
	if !strings.Contains(content, "[preview: first ") || !strings.Contains(content, "of 1200 rows]") {
		t.Fatalf("missing preview row range: %q", firstLine(content))
	}
	if !strings.Contains(content, "[NOTICE: preview only. a1 holds 1200 rows. Call read_artifact with a jq expression to read the rows you need. Do not re-run the query to see the rest.]") {
		t.Fatalf("missing preview-only notice: %q", content)
	}

	preview := between(content, "[preview: first ", "\n[NOTICE:")
	if preview == "" {
		t.Fatalf("could not isolate the preview from %q", content)
	}
	if tokens := EstimateTokens(preview); tokens > DefaultArtifactPreviewTokens {
		t.Errorf("preview is %d tokens, want at most %d", tokens, DefaultArtifactPreviewTokens)
	}
	if len(content) >= len(raw)/10 {
		t.Errorf("preview is not bounded: content %d bytes vs raw %d bytes", len(content), len(raw))
	}
}

func firstLine(s string) string {
	line, _, _ := strings.Cut(s, "\n")
	return line
}

// between returns the text after prefix up to the next occurrence of suffix.
func between(s, prefix, suffix string) string {
	_, rest, found := strings.Cut(s, prefix)
	if !found {
		return ""
	}
	out, _, _ := strings.Cut(rest, suffix)
	return out
}

// TestErrorResultsAreNotArtifacts pins the rule that an error result is never
// stored: its exact wording is a deterministic diagnostic the model depends on.
func TestErrorResultsAreNotArtifacts(t *testing.T) {
	loop := NewAgentLoop(nil, nil, log.DefaultLogger)
	store := NewArtifactStore(defaultArtifactStoreBytes)

	errText := "Tool call error: transport closed. " + bigLogArray(1200)
	out, stored := loop.ingestToolResult(errText, "grafana_query_loki_logs", store, true)
	if stored {
		t.Error("an error result must not be stored as an artifact")
	}
	if out != errText {
		t.Errorf("error result changed: got %d bytes, want %d", len(out), len(errText))
	}
	if _, ok := store.Get("a1"); ok {
		t.Error("no artifact should exist for an error result")
	}
}

// TestReadArtifactResultsAreNotReingested pins the rule that a paged read is
// delivered to the model. read_artifact output is already bounded by the tool's
// own cap; storing it again would replace the requested slice with a smaller
// preview and paging would never complete.
func TestReadArtifactResultsAreNotReingested(t *testing.T) {
	loop := NewAgentLoop(nil, nil, log.DefaultLogger)
	store := NewArtifactStore(defaultArtifactStoreBytes)

	content := bigLogArray(1200)
	out, stored := loop.ingestToolResult(content, readArtifactToolName, store, false)
	if stored {
		t.Error("a read_artifact result must not be stored as a new artifact")
	}
	if out != content {
		t.Errorf("read_artifact result changed: got %d bytes, want %d", len(out), len(content))
	}
	if _, ok := store.Get("a1"); ok {
		t.Error("no artifact should be created for a read_artifact result")
	}
}

// TestObjectEnvelopePreviewsItsLargestArray covers compact JSON envelopes: the
// rows sit in a top-level array inside an object, and the preview must show them
// rather than one truncated line.
func TestObjectEnvelopePreviewsItsLargestArray(t *testing.T) {
	rows := make([]string, 500)
	for i := range rows {
		rows[i] = fmt.Sprintf(`{"line":"row %d"}`, i)
	}
	envelope := `{"results":[` + strings.Join(rows, ",") + `],"total":500}`

	preview, count, shown, scope := previewArtifact(envelope, DefaultArtifactPreviewTokens)
	if count != 500 {
		t.Errorf("row count = %d, want 500", count)
	}
	if shown == 0 || shown >= count {
		t.Errorf("shown = %d, want a bounded preview of 500 rows", shown)
	}
	if scope != ".results" {
		t.Errorf("scope = %q, want .results", scope)
	}
	var decoded []map[string]any
	if err := json.Unmarshal([]byte(preview), &decoded); err != nil {
		t.Fatalf("preview is not a JSON array: %v", err)
	}
	if EstimateTokens(preview) > DefaultArtifactPreviewTokens {
		t.Errorf("preview is %d tokens, want at most %d", EstimateTokens(preview), DefaultArtifactPreviewTokens)
	}
}

// TestIngestToolResultPassthrough covers the two non-artifact paths for a
// non-error result: below the threshold, and too large to store at all.
func TestIngestToolResultPassthrough(t *testing.T) {
	loop := NewAgentLoop(nil, nil, log.DefaultLogger)

	small := `{"result":"ok"}`
	if out, stored := loop.ingestToolResult(small, "tool", NewArtifactStore(defaultArtifactStoreBytes), false); stored || out != small {
		t.Errorf("small result must pass through unchanged, got stored=%v %q", stored, out)
	}

	// Nil store: the result cannot be stored, so the bounded preview plus the
	// truncation notice must be returned instead of the raw payload.
	big := bigLogArray(1200)
	out, stored := loop.ingestToolResult(big, "tool", nil, false)
	if stored {
		t.Error("a nil store cannot store an artifact")
	}
	if !strings.Contains(out, "[NOTICE: result truncated to ") {
		t.Errorf("expected the truncation notice, got %q", out)
	}
	if len(out) >= len(big) {
		t.Errorf("fallback did not bound the result: %d >= %d", len(out), len(big))
	}
	if EstimateTokens(out) > DefaultArtifactPreviewTokens+200 {
		t.Errorf("fallback preview is %d tokens, want at most ~%d", EstimateTokens(out), DefaultArtifactPreviewTokens)
	}
}
