package plugin

import (
	"consensys-asko11y-app/pkg/agent"
	"consensys-asko11y-app/pkg/mcp"
	"consensys-asko11y-app/pkg/skills"
	"context"
	"encoding/json"
	"fmt"
	"hash/fnv"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/grafana/grafana-plugin-sdk-go/backend"
	"github.com/grafana/grafana-plugin-sdk-go/backend/log"
)

func newAgentRunTestPlugin(t *testing.T) *Plugin {
	t.Helper()

	logger := log.DefaultLogger
	proxy := mcp.NewProxy(context.Background(), logger)
	llmClient := agent.NewLLMClient(logger, http.DefaultClient)
	promptRegistry, err := NewPromptRegistry(PluginSettings{})
	if err != nil {
		t.Fatalf("NewPromptRegistry failed: %v", err)
	}

	return &Plugin{
		logger:         logger,
		mcpProxy:       proxy,
		agentLoop:      agent.NewAgentLoop(llmClient, proxy, logger),
		runStore:       NewRunStore(logger),
		sessionStore:   NewSessionStore(logger, resolveTTLDays(0, DefaultSessionTTLDays)),
		approvalBroker: NewInMemoryApprovalBroker(),
		approvalGrants: NewInMemoryApprovalGrantStore(),
		promptRegistry: promptRegistry,
		skillRegistry:  skills.NewRegistry(skills.Settings{}, logger),
		settings: PluginSettings{
			MaxTotalTokens:     agent.DefaultMaxTotalTokens,
			RecentMessageCount: 10,
		},
		runCancels: make(map[string]context.CancelFunc),
		dsCache:    make(map[string]dsCacheEntry),
	}
}

func newAgentRunRequest(t *testing.T, grafanaURL, targetURL, body string) *http.Request {
	t.Helper()

	req := httptest.NewRequest(http.MethodPost, targetURL, strings.NewReader(body))
	req = withTestIdentity(req, 2, "user-7", "Admin")
	cfg := backend.NewGrafanaCfg(map[string]string{
		"GF_APP_URL":                  grafanaURL,
		"GF_PLUGIN_APP_CLIENT_SECRET": "test-token",
	})
	return req.WithContext(backend.WithGrafanaConfig(req.Context(), cfg))
}

// withTestIdentity injects a server-side plugin context (org, user, role) the
// way Grafana populates it for real plugin resource calls. It replaces the
// X-Grafana-* identity headers, which the backend no longer trusts.
func withTestIdentity(req *http.Request, orgID int64, login, role string) *http.Request {
	return req.WithContext(backend.WithPluginContext(req.Context(), backend.PluginContext{
		OrgID: orgID,
		User:  &backend.User{Login: login, Role: role},
	}))
}

// testUserID mirrors getUserID so tests can pre-populate stores for the user
// that withTestIdentity injects.
func testUserID(login string) int64 {
	h := fnv.New64a()
	h.Write([]byte(login))
	return int64(h.Sum64() & 0x7FFFFFFFFFFFFFFF)
}

func TestHandleAgentTopologyAcceptsLimitQueryParamsWithoutGraphiti(t *testing.T) {
	plugin := newAgentRunTestPlugin(t)
	req := httptest.NewRequest(http.MethodGet, "/api/agent/topology?maxNodes=2&maxEdges=1", nil)
	req = withTestIdentity(req, 2, "user-7", "Admin")
	rec := httptest.NewRecorder()

	plugin.handleAgentTopology(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	var response AgentTopologyResponse
	if err := json.NewDecoder(rec.Body).Decode(&response); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if response.Enabled {
		t.Fatalf("enabled = true, want false without Graphiti tools")
	}
	if len(response.Nodes) != 0 || len(response.Edges) != 0 {
		t.Fatalf("topology = %+v, want empty graph", response)
	}
}

func newAgentRunLLMServer(t *testing.T) (*httptest.Server, <-chan agent.ChatCompletionRequest) {
	t.Helper()

	received := make(chan agent.ChatCompletionRequest, 4)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/plugins/grafana-llm-app/resources/openai/v1/chat/completions" {
			t.Errorf("unexpected LLM path %q", r.URL.Path)
		}
		var req agent.ChatCompletionRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Errorf("failed to decode LLM request: %v", err)
		}
		received <- req

		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprint(w, "data: {\"id\":\"run\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"ok\"},\"finish_reason\":null}]}\n\n")
		fmt.Fprint(w, "data: {\"id\":\"run\",\"choices\":[{\"index\":0,\"delta\":{},\"finish_reason\":\"stop\"}]}\n\n")
		fmt.Fprint(w, "data: [DONE]\n\n")
	}))

	return server, received
}

func receiveAgentRunLLMRequest(t *testing.T, ch <-chan agent.ChatCompletionRequest) agent.ChatCompletionRequest {
	t.Helper()
	select {
	case req := <-ch:
		return req
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for LLM request")
		return agent.ChatCompletionRequest{}
	}
}

func TestHandleAgentApprovalRequiresEditorOrAdmin(t *testing.T) {
	p := newAgentRunTestPlugin(t)
	p.runStore.CreateRun("run-1", testUserID("user-7"), 2, "session-1")

	req := httptest.NewRequest(http.MethodPost, "/api/agent/runs/run-1/approvals/tc_1", strings.NewReader(`{"decision":"approved"}`))
	req = withTestIdentity(req, 2, "user-7", "Viewer")
	rec := httptest.NewRecorder()

	p.handleAgentApproval(rec, req, "run-1", "tc_1")

	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for Viewer approval, got %d", rec.Code)
	}
}

func TestHandleAgentApprovalDeliversDecision(t *testing.T) {
	p := newAgentRunTestPlugin(t)
	wait, err := p.approvalBroker.Register(context.Background(), "run-1", agent.ApprovalRequestEvent{ApprovalID: "tc_1"})
	if err != nil {
		t.Fatalf("register approval failed: %v", err)
	}
	p.runStore.CreateRun("run-1", testUserID("user-7"), 2, "session-1")

	req := httptest.NewRequest(http.MethodPost, "/api/agent/runs/run-1/approvals/tc_1", strings.NewReader(`{"decision":"approved"}`))
	req = withTestIdentity(req, 2, "user-7", "Editor")
	rec := httptest.NewRecorder()

	p.handleAgentApproval(rec, req, "run-1", "tc_1")

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	waitCtx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	resolved, err := wait(waitCtx)
	if err != nil {
		t.Fatalf("wait failed: %v", err)
	}
	if resolved.Decision != "approved" {
		t.Fatalf("decision = %q, want approved", resolved.Decision)
	}
}

func TestHandleAgentApprovalApproveAlwaysPersistsToolGrant(t *testing.T) {
	p := newAgentRunTestPlugin(t)
	wait, err := p.approvalBroker.Register(context.Background(), "run-1", agent.ApprovalRequestEvent{ApprovalID: "tc_1"})
	if err != nil {
		t.Fatalf("register approval failed: %v", err)
	}
	p.runStore.CreateRun("run-1", testUserID("user-7"), 2, "session-1")
	p.runStore.AppendEvent("run-1", agent.SSEEvent{Type: "approval_request", Data: agent.ApprovalRequestEvent{
		ApprovalID: "tc_1",
		ToolCallID: "tc_1",
		ToolName:   "grafana_alerting_manage_rules",
		Risk:       "destructive",
		Reason:     "Tool is destructive or can delete/clear data.",
	}})

	req := httptest.NewRequest(http.MethodPost, "/api/agent/runs/run-1/approvals/tc_1", strings.NewReader(`{"decision":"approved","approvalScope":"always"}`))
	req = withTestIdentity(req, 2, "user-7", "Editor")
	rec := httptest.NewRecorder()

	p.handleAgentApproval(rec, req, "run-1", "tc_1")

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	if _, err := wait(context.Background()); err != nil {
		t.Fatalf("wait failed: %v", err)
	}
	granted, err := p.approvalGrants.Has(context.Background(), "session-1", "grafana_alerting_manage_rules")
	if err != nil {
		t.Fatalf("grant lookup failed: %v", err)
	}
	if !granted {
		t.Fatal("expected approve-always to persist a tool grant")
	}
	otherSessionGranted, err := p.approvalGrants.Has(context.Background(), "session-2", "grafana_alerting_manage_rules")
	if err != nil {
		t.Fatalf("other session grant lookup failed: %v", err)
	}
	if otherSessionGranted {
		t.Fatal("approve-always grant leaked into another session")
	}
}

func TestHandleAgentApprovalIsIdempotentForDuplicateDecision(t *testing.T) {
	p := newAgentRunTestPlugin(t)
	if _, err := p.approvalBroker.Register(context.Background(), "run-1", agent.ApprovalRequestEvent{ApprovalID: "tc_1"}); err != nil {
		t.Fatalf("register approval failed: %v", err)
	}
	p.runStore.CreateRun("run-1", testUserID("user-7"), 2)

	for i := 0; i < 2; i++ {
		req := httptest.NewRequest(http.MethodPost, "/api/agent/runs/run-1/approvals/tc_1", strings.NewReader(`{"decision":"approved"}`))
		req = withTestIdentity(req, 2, "user-7", "Editor")
		rec := httptest.NewRecorder()

		p.handleAgentApproval(rec, req, "run-1", "tc_1")

		if rec.Code != http.StatusOK {
			t.Fatalf("attempt %d: expected 200, got %d: %s", i+1, rec.Code, rec.Body.String())
		}
	}
}

func TestHandleAgentApprovalRejectsConflictingDuplicateDecision(t *testing.T) {
	p := newAgentRunTestPlugin(t)
	if _, err := p.approvalBroker.Register(context.Background(), "run-1", agent.ApprovalRequestEvent{ApprovalID: "tc_1"}); err != nil {
		t.Fatalf("register approval failed: %v", err)
	}
	p.runStore.CreateRun("run-1", testUserID("user-7"), 2)

	req := httptest.NewRequest(http.MethodPost, "/api/agent/runs/run-1/approvals/tc_1", strings.NewReader(`{"decision":"approved"}`))
	req = withTestIdentity(req, 2, "user-7", "Editor")
	p.handleAgentApproval(httptest.NewRecorder(), req, "run-1", "tc_1")

	conflictReq := httptest.NewRequest(http.MethodPost, "/api/agent/runs/run-1/approvals/tc_1", strings.NewReader(`{"decision":"rejected"}`))
	conflictReq = withTestIdentity(conflictReq, 2, "user-7", "Editor")
	rec := httptest.NewRecorder()

	p.handleAgentApproval(rec, conflictReq, "run-1", "tc_1")

	if rec.Code != http.StatusConflict {
		t.Fatalf("expected 409, got %d: %s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), "Approval already resolved as approved") {
		t.Fatalf("unexpected conflict message: %s", rec.Body.String())
	}
}

func TestHandleAgentApprovalUnknownPendingStillConflicts(t *testing.T) {
	p := newAgentRunTestPlugin(t)
	p.runStore.CreateRun("run-1", testUserID("user-7"), 2)

	req := httptest.NewRequest(http.MethodPost, "/api/agent/runs/run-1/approvals/tc_1", strings.NewReader(`{"decision":"approved"}`))
	req = withTestIdentity(req, 2, "user-7", "Editor")
	rec := httptest.NewRecorder()

	p.handleAgentApproval(rec, req, "run-1", "tc_1")

	if rec.Code != http.StatusConflict {
		t.Fatalf("expected 409, got %d: %s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), "Approval is not pending or has expired") {
		t.Fatalf("unexpected response: %s", rec.Body.String())
	}
}

func TestApprovalRegistrarTimesOutPendingApproval(t *testing.T) {
	p := newAgentRunTestPlugin(t)
	oldTimeout := approvalTimeout
	approvalTimeout = 10 * time.Millisecond
	defer func() { approvalTimeout = oldTimeout }()

	register := p.approvalRegistrar("run-1")
	wait, err := register(context.Background(), agent.ApprovalRequestEvent{ApprovalID: "tc_1"})
	if err != nil {
		t.Fatalf("register approval failed: %v", err)
	}

	resolved, err := wait(context.Background())
	if err != nil {
		t.Fatalf("wait failed: %v", err)
	}
	if resolved.Decision != "rejected" || resolved.Comment != "approval timed out" {
		t.Fatalf("unexpected timeout resolution: %+v", resolved)
	}
}

func TestBuiltInMCPBaseURL(t *testing.T) {
	t.Run("default returns localhost:3000", func(t *testing.T) {
		got := builtInMCPBaseURL(PluginSettings{})
		if got != "http://localhost:3000" {
			t.Errorf("builtInMCPBaseURL() = %q, want %q", got, "http://localhost:3000")
		}
	})

	t.Run("respects setting", func(t *testing.T) {
		got := builtInMCPBaseURL(PluginSettings{BuiltInMCPBaseURL: "http://grafana.svc:3000"})
		if got != "http://grafana.svc:3000" {
			t.Errorf("builtInMCPBaseURL() = %q, want %q", got, "http://grafana.svc:3000")
		}
	})

	t.Run("strips trailing slash", func(t *testing.T) {
		got := builtInMCPBaseURL(PluginSettings{BuiltInMCPBaseURL: "http://grafana.svc:3000/"})
		if got != "http://grafana.svc:3000" {
			t.Errorf("builtInMCPBaseURL() = %q, want %q", got, "http://grafana.svc:3000")
		}
	})
}

func TestResolveGrafanaURL(t *testing.T) {
	t.Run("uses local Grafana URL before AppURL when enabled", func(t *testing.T) {
		cfg := backend.NewGrafanaCfg(map[string]string{
			"GF_APP_URL": "https://mystack.grafana.net/",
		})
		url, source := resolveGrafanaURL(PluginSettings{UseLocalGrafanaURL: true}, cfg)
		if url != "http://127.0.0.1:3000" {
			t.Errorf("url = %q, want %q", url, "http://127.0.0.1:3000")
		}
		if source != "plugin-settings.useLocalGrafanaURL" {
			t.Errorf("source = %q, want %q", source, "plugin-settings.useLocalGrafanaURL")
		}
	})

	t.Run("uses configured local Grafana port", func(t *testing.T) {
		url, _ := resolveGrafanaURL(PluginSettings{UseLocalGrafanaURL: true, LocalGrafanaPort: 13000}, nil)
		if url != "http://127.0.0.1:13000" {
			t.Errorf("url = %q, want %q", url, "http://127.0.0.1:13000")
		}
	})

	t.Run("uses AppURL from GrafanaCfg when available", func(t *testing.T) {
		cfg := backend.NewGrafanaCfg(map[string]string{
			"GF_APP_URL": "https://mystack.grafana.net/",
		})
		url, source := resolveGrafanaURL(PluginSettings{}, cfg)
		if url != "https://mystack.grafana.net" {
			t.Errorf("url = %q, want %q", url, "https://mystack.grafana.net")
		}
		if source != "GrafanaConfig.AppURL" {
			t.Errorf("source = %q, want %q", source, "GrafanaConfig.AppURL")
		}
	})

	t.Run("falls back to builtInMCPBaseURL when AppURL is empty", func(t *testing.T) {
		cfg := backend.NewGrafanaCfg(map[string]string{})
		url, source := resolveGrafanaURL(PluginSettings{BuiltInMCPBaseURL: "http://grafana.svc:3000"}, cfg)
		if url != "http://grafana.svc:3000" {
			t.Errorf("url = %q, want %q", url, "http://grafana.svc:3000")
		}
		if source != "config-fallback" {
			t.Errorf("source = %q, want %q", source, "config-fallback")
		}
	})

	t.Run("falls back to localhost when cfg is nil", func(t *testing.T) {
		url, source := resolveGrafanaURL(PluginSettings{}, nil)
		if url != "http://localhost:3000" {
			t.Errorf("url = %q, want %q", url, "http://localhost:3000")
		}
		if source != "config-fallback" {
			t.Errorf("source = %q, want %q", source, "config-fallback")
		}
	})

	t.Run("AppURL takes precedence over builtInMCPBaseURL setting", func(t *testing.T) {
		cfg := backend.NewGrafanaCfg(map[string]string{
			"GF_APP_URL": "https://cloud.grafana.net",
		})
		url, _ := resolveGrafanaURL(PluginSettings{BuiltInMCPBaseURL: "http://localhost:3000"}, cfg)
		if url != "https://cloud.grafana.net" {
			t.Errorf("url = %q, want %q", url, "https://cloud.grafana.net")
		}
	})
}

func TestHandleAgentRunRejectsInvalidModel(t *testing.T) {
	p := &Plugin{logger: log.DefaultLogger}
	req := httptest.NewRequest(http.MethodPost, "/api/agent/run?model=opus", strings.NewReader(`{"message":"hello"}`))
	rec := httptest.NewRecorder()

	p.handleAgentRun(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusBadRequest)
	}
}

func TestHandleAgentRunPersistsNewSessionModel(t *testing.T) {
	llmServer, received := newAgentRunLLMServer(t)
	defer llmServer.Close()

	p := newAgentRunTestPlugin(t)
	req := newAgentRunRequest(t, llmServer.URL, "/api/agent/run?model=base", `{"message":"hello","type":"chat"}`)
	rec := httptest.NewRecorder()

	p.handleAgentRun(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d: %s", rec.Code, http.StatusOK, rec.Body.String())
	}
	var body struct {
		SessionID string `json:"sessionId"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("failed to decode response: %v", err)
	}
	session, err := p.sessionStore.GetSession(body.SessionID, testUserID("user-7"), 2)
	if err != nil {
		t.Fatalf("GetSession failed: %v", err)
	}
	if session.Model != "base" {
		t.Fatalf("expected session model base, got %q", session.Model)
	}
	if got := receiveAgentRunLLMRequest(t, received); got.Model != "base" {
		t.Fatalf("expected LLM model base, got %q", got.Model)
	}
}

func TestHandleAgentRunAutoSelectsBaseWhenModelOmitted(t *testing.T) {
	llmServer, received := newAgentRunLLMServer(t)
	defer llmServer.Close()

	p := newAgentRunTestPlugin(t)
	req := newAgentRunRequest(t, llmServer.URL, "/api/agent/run", `{"message":"hello","type":"chat"}`)
	rec := httptest.NewRecorder()

	p.handleAgentRun(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d: %s", rec.Code, http.StatusOK, rec.Body.String())
	}
	var body struct {
		SessionID   string `json:"sessionId"`
		Model       string `json:"model"`
		ModelSource string `json:"modelSource"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("failed to decode response: %v", err)
	}
	if body.Model != "base" || body.ModelSource != "auto" {
		t.Fatalf("unexpected model response: %+v", body)
	}
	session, err := p.sessionStore.GetSession(body.SessionID, testUserID("user-7"), 2)
	if err != nil {
		t.Fatalf("GetSession failed: %v", err)
	}
	if session.Model != "" {
		t.Fatalf("auto-selected model should not lock the session, got %q", session.Model)
	}
	if got := receiveAgentRunLLMRequest(t, received); got.Model != "base" {
		t.Fatalf("expected LLM model base, got %q", got.Model)
	}
}

func TestHandleAgentRunAutoSelectsLargeForInvestigation(t *testing.T) {
	llmServer, received := newAgentRunLLMServer(t)
	defer llmServer.Close()

	p := newAgentRunTestPlugin(t)
	req := newAgentRunRequest(t, llmServer.URL, "/api/agent/run", `{"message":"why is checkout erroring","type":"investigation"}`)
	rec := httptest.NewRecorder()

	p.handleAgentRun(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d: %s", rec.Code, http.StatusOK, rec.Body.String())
	}
	if got := receiveAgentRunLLMRequest(t, received); got.Model != "large" {
		t.Fatalf("expected LLM model large, got %q", got.Model)
	}
}

func TestHandleAgentRunUsesStoredSessionModelWhenQueryOmitted(t *testing.T) {
	llmServer, received := newAgentRunLLMServer(t)
	defer llmServer.Close()

	p := newAgentRunTestPlugin(t)
	session, err := p.sessionStore.CreateSession(testUserID("user-7"), 2, "existing", []SessionMessage{{Role: "user", Content: "previous"}})
	if err != nil {
		t.Fatalf("CreateSession failed: %v", err)
	}
	model := "large"
	if err := p.sessionStore.UpdateSession(session.ID, testUserID("user-7"), 2, SessionUpdate{Model: &model}); err != nil {
		t.Fatalf("UpdateSession failed: %v", err)
	}

	req := newAgentRunRequest(t, llmServer.URL, "/api/agent/run", fmt.Sprintf(`{"message":"follow up","sessionId":%q}`, session.ID))
	rec := httptest.NewRecorder()

	p.handleAgentRun(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d: %s", rec.Code, http.StatusOK, rec.Body.String())
	}
	if got := receiveAgentRunLLMRequest(t, received); got.Model != "large" {
		t.Fatalf("expected LLM model large, got %q", got.Model)
	}
}

func TestHandleAgentRunRejectsConflictingSessionModel(t *testing.T) {
	p := newAgentRunTestPlugin(t)
	session, err := p.sessionStore.CreateSession(testUserID("user-7"), 2, "existing", []SessionMessage{{Role: "user", Content: "previous"}})
	if err != nil {
		t.Fatalf("CreateSession failed: %v", err)
	}
	model := "base"
	if err := p.sessionStore.UpdateSession(session.ID, testUserID("user-7"), 2, SessionUpdate{Model: &model}); err != nil {
		t.Fatalf("UpdateSession failed: %v", err)
	}

	req := newAgentRunRequest(t, "http://grafana.test", "/api/agent/run?model=large", fmt.Sprintf(`{"message":"follow up","sessionId":%q}`, session.ID))
	rec := httptest.NewRecorder()

	p.handleAgentRun(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusBadRequest)
	}
}

func TestReconstructAssistantMessage(t *testing.T) {
	t.Run("merges tool_call_start and tool_call_result by ID", func(t *testing.T) {
		events := []agent.SSEEvent{
			{Type: "tool_call_start", Data: agent.ToolCallStartEvent{ID: "tc1", Name: "query_prometheus", Arguments: `{"expr":"up"}`}},
			{Type: "tool_call_result", Data: agent.ToolCallResultEvent{ID: "tc1", Name: "query_prometheus", Content: "result data"}},
			{Type: "content", Data: agent.ContentEvent{Content: "Here are the results."}},
		}

		msg := reconstructAssistantMessage(events)

		if msg.Content != "Here are the results." {
			t.Errorf("content = %q, want %q", msg.Content, "Here are the results.")
		}

		var toolCalls []map[string]interface{}
		if err := json.Unmarshal(msg.ToolCalls, &toolCalls); err != nil {
			t.Fatalf("failed to unmarshal toolCalls: %v", err)
		}

		if len(toolCalls) != 1 {
			t.Fatalf("expected 1 tool call, got %d", len(toolCalls))
		}

		tc := toolCalls[0]
		if tc["name"] != "query_prometheus" {
			t.Errorf("name = %v, want %q", tc["name"], "query_prometheus")
		}
		if tc["running"] != false {
			t.Errorf("running = %v, want false", tc["running"])
		}
		if tc["arguments"] != `{"expr":"up"}` {
			t.Errorf("arguments = %v, want %q", tc["arguments"], `{"expr":"up"}`)
		}
		resp, ok := tc["response"].(map[string]interface{})
		if !ok {
			t.Fatalf("response missing or not a map")
		}
		contentArr, ok := resp["content"].([]interface{})
		if !ok || len(contentArr) == 0 {
			t.Fatalf("response.content missing")
		}
		block, ok := contentArr[0].(map[string]interface{})
		if !ok || block["text"] != "result data" {
			t.Errorf("response content text = %v, want %q", block["text"], "result data")
		}
	})

	t.Run("multiple tool calls maintain order", func(t *testing.T) {
		events := []agent.SSEEvent{
			{Type: "tool_call_start", Data: agent.ToolCallStartEvent{ID: "a", Name: "tool_a", Arguments: "{}"}},
			{Type: "tool_call_start", Data: agent.ToolCallStartEvent{ID: "b", Name: "tool_b", Arguments: "{}"}},
			{Type: "tool_call_result", Data: agent.ToolCallResultEvent{ID: "b", Name: "tool_b", Content: "b result"}},
			{Type: "tool_call_result", Data: agent.ToolCallResultEvent{ID: "a", Name: "tool_a", Content: "a result"}},
		}

		msg := reconstructAssistantMessage(events)
		var toolCalls []map[string]interface{}
		if err := json.Unmarshal(msg.ToolCalls, &toolCalls); err != nil {
			t.Fatalf("failed to unmarshal toolCalls: %v", err)
		}

		if len(toolCalls) != 2 {
			t.Fatalf("expected 2 tool calls, got %d", len(toolCalls))
		}
		if toolCalls[0]["name"] != "tool_a" {
			t.Errorf("first tool = %v, want tool_a", toolCalls[0]["name"])
		}
		if toolCalls[1]["name"] != "tool_b" {
			t.Errorf("second tool = %v, want tool_b", toolCalls[1]["name"])
		}
	})

	t.Run("error tool call result", func(t *testing.T) {
		events := []agent.SSEEvent{
			{Type: "tool_call_start", Data: agent.ToolCallStartEvent{ID: "e1", Name: "bad_tool", Arguments: "{}"}},
			{Type: "tool_call_result", Data: agent.ToolCallResultEvent{ID: "e1", Name: "bad_tool", Content: "something failed", IsError: true}},
		}

		msg := reconstructAssistantMessage(events)
		var toolCalls []map[string]interface{}
		if err := json.Unmarshal(msg.ToolCalls, &toolCalls); err != nil {
			t.Fatalf("failed to unmarshal toolCalls: %v", err)
		}

		if len(toolCalls) != 1 {
			t.Fatalf("expected 1 tool call, got %d", len(toolCalls))
		}
		if toolCalls[0]["error"] != "something failed" {
			t.Errorf("error = %v, want %q", toolCalls[0]["error"], "something failed")
		}
		if toolCalls[0]["response"] != nil {
			t.Errorf("response should be nil for error tool call")
		}
	})
}

func TestHandlePromptDefaults(t *testing.T) {
	p := &Plugin{logger: log.DefaultLogger, skillRegistry: skills.NewRegistry(skills.Settings{}, log.DefaultLogger)}

	t.Run("GET returns only defaultSystemPrompt", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/prompt-defaults", nil)
		rec := httptest.NewRecorder()
		p.handlePromptDefaults(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusOK)
		}

		var body map[string]string
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("failed to decode response: %v", err)
		}

		if body["defaultSystemPrompt"] == "" {
			t.Error("defaultSystemPrompt is empty")
		}
		if body["defaultSystemPrompt"] != DefaultSystemPrompt {
			t.Error("defaultSystemPrompt does not match Go constant")
		}
		if len(body) != 1 {
			t.Errorf("response has %d keys, want 1: %v", len(body), body)
		}
		for _, removed := range []string{"investigationPrompt", "performancePrompt"} {
			if _, ok := body[removed]; ok {
				t.Errorf("%s is still returned, but the field was removed", removed)
			}
		}
	})

	t.Run("POST returns 405", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodPost, "/api/prompt-defaults", nil)
		rec := httptest.NewRecorder()
		p.handlePromptDefaults(rec, req)

		if rec.Code != http.StatusMethodNotAllowed {
			t.Errorf("status = %d, want %d", rec.Code, http.StatusMethodNotAllowed)
		}
	})
}

func TestConsumeAgentEvents_IncrementsSessionStats(t *testing.T) {
	p := newAgentRunTestPlugin(t)
	session, err := p.sessionStore.CreateSession(testUserID("user-7"), 2, "", nil)
	if err != nil {
		t.Fatalf("CreateSession failed: %v", err)
	}
	p.runStore.CreateRun("run-1", testUserID("user-7"), 2, session.ID)

	eventCh := make(chan agent.SSEEvent, 4)
	eventCh <- agent.SSEEvent{Type: "content", Data: agent.ContentEvent{Content: "hi"}}
	eventCh <- agent.SSEEvent{
		Type: "done",
		Data: agent.DoneEvent{
			TotalIterations:  2,
			PromptTokens:     100,
			CompletionTokens: 20,
			TotalTokens:      120,
			ToolCallCount:    3,
		},
	}
	close(eventCh)

	p.consumeAgentEvents("run-1", session.ID, testUserID("user-7"), "admin", 2, "Org2", "base", eventCh)

	got, err := p.sessionStore.GetSession(session.ID, testUserID("user-7"), 2)
	if err != nil {
		t.Fatalf("GetSession failed: %v", err)
	}
	if got.RunCount != 1 || got.TotalIterations != 2 || got.ToolCallCount != 3 {
		t.Fatalf("unexpected stats: %+v", got)
	}
	if got.PromptTokens != 100 || got.CompletionTokens != 20 || got.TotalTokens != 120 {
		t.Fatalf("unexpected tokens: %+v", got)
	}
}

func TestConsumeAgentEvents_DoesNotIncrementStatsOnError(t *testing.T) {
	p := newAgentRunTestPlugin(t)
	session, err := p.sessionStore.CreateSession(testUserID("user-7"), 2, "", nil)
	if err != nil {
		t.Fatalf("CreateSession failed: %v", err)
	}
	p.runStore.CreateRun("run-1", testUserID("user-7"), 2, session.ID)

	eventCh := make(chan agent.SSEEvent, 2)
	eventCh <- agent.SSEEvent{Type: "error", Data: agent.ErrorEvent{Message: "boom"}}
	close(eventCh)

	p.consumeAgentEvents("run-1", session.ID, testUserID("user-7"), "admin", 2, "Org2", "base", eventCh)

	got, err := p.sessionStore.GetSession(session.ID, testUserID("user-7"), 2)
	if err != nil {
		t.Fatalf("GetSession failed: %v", err)
	}
	if got.RunCount != 0 {
		t.Fatalf("expected no stats increment on error, got RunCount=%d", got.RunCount)
	}
}

func TestHandleGetSessionStats_ReturnsAccumulatedStats(t *testing.T) {
	p := newAgentRunTestPlugin(t)
	session, err := p.sessionStore.CreateSession(testUserID("user-7"), 2, "", []SessionMessage{{Role: "user", Content: "hi"}})
	if err != nil {
		t.Fatalf("CreateSession failed: %v", err)
	}
	delta := SessionStatsDelta{
		RunCount: 1, TotalIterations: 3, ToolCallCount: 2,
		PromptTokens: 100, CompletionTokens: 20, TotalTokens: 120,
	}
	if err := p.sessionStore.IncrementStats(session.ID, testUserID("user-7"), 2, delta); err != nil {
		t.Fatalf("IncrementStats failed: %v", err)
	}

	req := httptest.NewRequest(http.MethodGet, "/api/sessions/"+session.ID+"/stats", nil)
	req = withTestIdentity(req, 2, "user-7", "")
	rec := httptest.NewRecorder()

	p.handleGetSessionStats(rec, req, session.ID)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	var body map[string]interface{}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("failed to decode response: %v", err)
	}
	if body["sessionId"] != session.ID {
		t.Errorf("sessionId = %v, want %q", body["sessionId"], session.ID)
	}
	if body["runCount"].(float64) != 1 || body["toolCallCount"].(float64) != 2 {
		t.Errorf("unexpected stats body: %+v", body)
	}
	if body["totalTokens"].(float64) != 120 {
		t.Errorf("totalTokens = %v, want 120", body["totalTokens"])
	}
}

func TestHandleGetSessionStats_NotFoundForMissingSession(t *testing.T) {
	p := newAgentRunTestPlugin(t)

	req := httptest.NewRequest(http.MethodGet, "/api/sessions/does-not-exist/stats", nil)
	req = withTestIdentity(req, 2, "user-7", "")
	rec := httptest.NewRecorder()

	p.handleGetSessionStats(rec, req, "does-not-exist")

	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusNotFound)
	}
}

func TestHandleGetSessionStats_NotFoundForWrongOwner(t *testing.T) {
	p := newAgentRunTestPlugin(t)
	session, err := p.sessionStore.CreateSession(testUserID("user-7"), 2, "", []SessionMessage{{Role: "user", Content: "hi"}})
	if err != nil {
		t.Fatalf("CreateSession failed: %v", err)
	}

	req := httptest.NewRequest(http.MethodGet, "/api/sessions/"+session.ID+"/stats", nil)
	req = withTestIdentity(req, 2, "user-999", "")
	rec := httptest.NewRecorder()

	p.handleGetSessionStats(rec, req, session.ID)

	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want %d (ownership must not leak as 403)", rec.Code, http.StatusNotFound)
	}
}

func TestHandleSessionRouter_DispatchesStats(t *testing.T) {
	p := newAgentRunTestPlugin(t)
	session, err := p.sessionStore.CreateSession(testUserID("user-7"), 2, "", []SessionMessage{{Role: "user", Content: "hi"}})
	if err != nil {
		t.Fatalf("CreateSession failed: %v", err)
	}
	if err := p.sessionStore.IncrementStats(session.ID, testUserID("user-7"), 2, SessionStatsDelta{RunCount: 1}); err != nil {
		t.Fatalf("IncrementStats failed: %v", err)
	}

	req := httptest.NewRequest(http.MethodGet, "/api/sessions/"+session.ID+"/stats", nil)
	req = withTestIdentity(req, 2, "user-7", "")
	rec := httptest.NewRecorder()

	p.handleSessionRouter(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	var body map[string]interface{}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("failed to decode response: %v", err)
	}
	if body["runCount"].(float64) != 1 {
		t.Errorf("unexpected stats body: %+v", body)
	}
}

func TestHandleSessionRouter_PinAndArchive(t *testing.T) {
	p := newAgentRunTestPlugin(t)
	session, err := p.sessionStore.CreateSession(testUserID("user-7"), 2, "", []SessionMessage{{Role: "user", Content: "hi"}})
	if err != nil {
		t.Fatalf("CreateSession failed: %v", err)
	}

	pinBody := strings.NewReader(`{"pinned":true}`)
	pinReq := httptest.NewRequest(http.MethodPut, "/api/sessions/"+session.ID, pinBody)
	pinReq = withTestIdentity(pinReq, 2, "user-7", "")
	pinRec := httptest.NewRecorder()
	p.handleSessionRouter(pinRec, pinReq)

	if pinRec.Code != http.StatusOK {
		t.Fatalf("pin status = %d, body = %s", pinRec.Code, pinRec.Body.String())
	}

	rename := `{"title":"Renamed","archived":true}`
	renameReq := httptest.NewRequest(http.MethodPut, "/api/sessions/"+session.ID, strings.NewReader(rename))
	renameReq = withTestIdentity(renameReq, 2, "user-7", "")
	renameRec := httptest.NewRecorder()
	p.handleSessionRouter(renameRec, renameReq)
	if renameRec.Code != http.StatusOK {
		t.Fatalf("rename status = %d, body = %s", renameRec.Code, renameRec.Body.String())
	}

	got, err := p.sessionStore.GetSession(session.ID, testUserID("user-7"), 2)
	if err != nil {
		t.Fatalf("GetSession failed: %v", err)
	}
	if !got.Pinned || !got.Archived {
		t.Fatalf("pinned=%v archived=%v, want both true", got.Pinned, got.Archived)
	}
	if got.Title != "Renamed" {
		t.Fatalf("title = %q, want Renamed", got.Title)
	}
}
