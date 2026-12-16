package plugin

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/grafana/grafana-plugin-sdk-go/backend"
)

func TestCompileLLMRequestFieldsRejectsInvalidConfig(t *testing.T) {
	tooMany := make([]LLMRequestField, maxLLMRequestFields+1)
	for i := range tooMany {
		tooMany[i] = LLMRequestField{Name: fmt.Sprintf("f%d", i), Template: "x"}
	}
	cases := map[string][]LLMRequestField{
		"too many":           tooMany,
		"invalid name":       {{Name: "User", Template: "x"}},
		"two nesting":        {{Name: "metadata.a.b", Template: "x"}},
		"reserved":           {{Name: "model", Template: "x"}},
		"reserved nested":    {{Name: "messages.x", Template: "x"}},
		"duplicate":          {{Name: "user", Template: "a"}, {Name: "user", Template: "b"}},
		"value and object":   {{Name: "metadata", Template: "a"}, {Name: "metadata.k", Template: "b"}},
		"syntax error":       {{Name: "user", Template: "{{ .UserLogin "}},
		"unknown variable":   {{Name: "user", Template: "{{ .Unknown }}"}},
		"unknown function":   {{Name: "user", Template: "{{ env \"HOME\" }}"}},
		"removed function":   {{Name: "user", Template: "{{ genPrivateKey \"rsa\" }}"}},
		"network function":   {{Name: "user", Template: "{{ getHostByName \"example.com\" }}"}},
		"expandenv function": {{Name: "user", Template: "{{ expandenv \"$HOME\" }}"}},
	}
	for name, fields := range cases {
		t.Run(name, func(t *testing.T) {
			r := newLLMRequestFields(fields, "salt")
			if r.Err() == nil {
				t.Fatal("expected an invalid configuration")
			}
			if !errors.Is(r.Err(), errLLMRequestFieldsInvalid) {
				t.Fatalf("error %v does not wrap errLLMRequestFieldsInvalid", r.Err())
			}
			if _, err := r.Render(llmIdentity{UserLogin: "alice"}); err == nil {
				t.Fatal("Render must fail on an invalid configuration")
			}
		})
	}
}

func TestLLMRequestFieldsDisabledByDefault(t *testing.T) {
	r := newLLMRequestFields(nil, "salt")
	if r != nil {
		t.Fatalf("expected nil renderer without fields, got %+v", r)
	}
	if err := r.Err(); err != nil {
		t.Fatalf("Err() = %v, want nil", err)
	}
	got, err := r.Render(llmIdentity{UserLogin: "alice"})
	if err != nil || got != nil {
		t.Fatalf("Render() = %v, %v; want nil, nil", got, err)
	}
}

func TestLLMRequestFieldsRender(t *testing.T) {
	r := newLLMRequestFields([]LLMRequestField{
		{Name: "user", Template: `{{ printf "%s|%s" .Salt .UserLogin | sha256sum | trunc 16 | printf "asko11y:%s:%s" .OrgID }}`},
		{Name: "metadata.grafana_org", Template: "my-org"},
		{Name: "metadata.workflow", Template: "{{ .Workflow }}"},
		{Name: "safety_identifier", Template: "{{ .UserEmail }}"},
	}, "s3cret")
	if err := r.Err(); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	got, err := r.Render(llmIdentity{UserLogin: "alice", OrgID: "2", UserEmail: ""})
	if err != nil {
		t.Fatalf("Render failed: %v", err)
	}
	sum := sha256.Sum256([]byte("s3cret|alice"))
	wantUser := "asko11y:2:" + hex.EncodeToString(sum[:])[:16]
	if got["user"] != wantUser {
		t.Fatalf("user = %v, want %s", got["user"], wantUser)
	}
	meta, ok := got["metadata"].(map[string]string)
	if !ok || meta["grafana_org"] != "my-org" {
		t.Fatalf("metadata = %#v, want grafana_org=my-org", got["metadata"])
	}
	if _, ok := meta["workflow"]; ok {
		t.Fatal("empty metadata value must be omitted")
	}
	if _, ok := got["safety_identifier"]; ok {
		t.Fatal("empty top-level value must be omitted")
	}
}

func TestLLMRequestFieldsRenderAllEmptyReturnsNil(t *testing.T) {
	r := newLLMRequestFields([]LLMRequestField{{Name: "user", Template: "{{ .UserEmail }}"}}, "")
	got, err := r.Render(llmIdentity{})
	if err != nil || got != nil {
		t.Fatalf("Render() = %v, %v; want nil, nil", got, err)
	}
}

func TestLLMRequestFieldsRenderFailsForOneIdentity(t *testing.T) {
	// The load-time dry run uses Login "login", so this template passes it.
	r := newLLMRequestFields([]LLMRequestField{
		{Name: "user", Template: `{{ if eq .UserLogin "bob" }}{{ fail "blocked" }}{{ end }}{{ .UserLogin }}`},
	}, "")
	if err := r.Err(); err != nil {
		t.Fatalf("Err() = %v, want a valid configuration", err)
	}

	if _, err := r.Render(llmIdentity{UserLogin: "bob"}); err == nil || !strings.Contains(err.Error(), `field "user"`) {
		t.Fatalf("Render(bob) error = %v, want a field error", err)
	}
	if err := r.Err(); err != nil {
		t.Fatalf("a render failure must not invalidate the configuration: %v", err)
	}
	got, err := r.Render(llmIdentity{UserLogin: "alice"})
	if err != nil || got["user"] != "alice" {
		t.Fatalf("Render(alice) = %v, %v; want user=alice", got, err)
	}
}

func TestLLMIdentityFromRequest(t *testing.T) {
	req := httptest.NewRequest(http.MethodPost, "/api/agent/run", nil)
	req = req.WithContext(backend.WithPluginContext(req.Context(), backend.PluginContext{
		OrgID: 3,
		User:  &backend.User{Login: "jdoe", Email: "jdoe@example.com", Name: "Jane Doe", Role: "Editor"},
	}))

	got := llmIdentityFromRequest(req)
	want := llmIdentity{
		UserLogin: "jdoe", UserEmail: "jdoe@example.com", UserName: "Jane Doe", UserRole: "Editor",
		UserID: testUserID("jdoe"), OrgID: "3",
	}
	if got != want {
		t.Fatalf("identity = %+v, want %+v", got, want)
	}
}

func TestLLMIdentityFromRequestWithoutUser(t *testing.T) {
	req := httptest.NewRequest(http.MethodPost, "/api/agent/run", nil)

	got := llmIdentityFromRequest(req)
	want := llmIdentity{UserLogin: "unknown", UserRole: "Viewer", OrgID: "1"}
	if got != want {
		t.Fatalf("identity = %+v, want %+v", got, want)
	}
}

func TestLLMRequestFieldsTruncatesOnRuneBoundary(t *testing.T) {
	r := newLLMRequestFields([]LLMRequestField{{Name: "user", Template: "a{{ .UserLogin }}"}}, "")
	got, err := r.Render(llmIdentity{UserLogin: strings.Repeat("é", maxLLMFieldValueLen)})
	if err != nil {
		t.Fatalf("Render failed: %v", err)
	}
	v := got["user"].(string)
	if len(v) > maxLLMFieldValueLen {
		t.Fatalf("len = %d, want <= %d", len(v), maxLLMFieldValueLen)
	}
	if !strings.HasPrefix(v, "a") || !utf8.ValidString(v) {
		t.Fatalf("value is not valid UTF-8: %q", v)
	}
}

func TestHandleAgentRunSendsLLMRequestFields(t *testing.T) {
	bodies := make(chan map[string]json.RawMessage, 4)
	llmServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(io.LimitReader(r.Body, 1<<20))
		var m map[string]json.RawMessage
		if err := json.Unmarshal(raw, &m); err != nil {
			t.Errorf("decode LLM request: %v", err)
		}
		bodies <- m
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprint(w, "data: {\"id\":\"run\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"ok\"},\"finish_reason\":\"stop\"}]}\n\n")
		fmt.Fprint(w, "data: [DONE]\n\n")
	}))
	defer llmServer.Close()

	p := newAgentRunTestPlugin(t)
	p.llmFields = newLLMRequestFields([]LLMRequestField{
		{Name: "user", Template: "{{ .UserLogin }}@{{ .OrgID }}"},
		{Name: "metadata.role", Template: "{{ .UserRole }}"},
		{Name: "metadata.org", Template: "{{ .OrgName }}"},
	}, "")
	req := newAgentRunRequest(t, llmServer.URL, "/api/agent/run?model=base", `{"message":"hello","type":"chat","orgName":"Team B"}`)
	rec := httptest.NewRecorder()

	p.handleAgentRun(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", rec.Code, rec.Body.String())
	}
	select {
	case body := <-bodies:
		if string(body["user"]) != `"user-7@2"` {
			t.Fatalf("user = %s, want \"user-7@2\"", body["user"])
		}
		if string(body["metadata"]) != `{"org":"Team B","role":"Admin"}` {
			t.Fatalf("metadata = %s", body["metadata"])
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for LLM request")
	}
}

func TestHandleAgentRunRejectsInvalidLLMRequestFields(t *testing.T) {
	p := newAgentRunTestPlugin(t)
	p.llmFields = newLLMRequestFields([]LLMRequestField{{Name: "model", Template: "x"}}, "")
	req := newAgentRunRequest(t, "http://127.0.0.1:1", "/api/agent/run", `{"message":"hello","type":"chat"}`)
	rec := httptest.NewRecorder()

	p.handleAgentRun(rec, req)

	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500", rec.Code)
	}
	if strings.Contains(rec.Body.String(), "reserved") {
		t.Fatalf("response leaks the internal error: %s", rec.Body.String())
	}
}

func TestHandleAgentRunRejectsLLMRequestFieldsRenderFailure(t *testing.T) {
	llmCalled := make(chan struct{}, 1)
	llmServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		llmCalled <- struct{}{}
	}))
	defer llmServer.Close()

	p := newAgentRunTestPlugin(t)
	p.llmFields = newLLMRequestFields([]LLMRequestField{
		{Name: "user", Template: `{{ if eq .UserLogin "user-7" }}{{ fail "secret detail" }}{{ end }}{{ .UserLogin }}`},
	}, "")
	if err := p.llmFields.Err(); err != nil {
		t.Fatalf("configuration must pass the load-time dry run: %v", err)
	}
	req := newAgentRunRequest(t, llmServer.URL, "/api/agent/run?model=base", `{"message":"hello","type":"chat"}`)
	rec := httptest.NewRecorder()

	p.handleAgentRun(rec, req)

	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500", rec.Code)
	}
	if strings.Contains(rec.Body.String(), "secret detail") {
		t.Fatalf("response leaks the template error: %s", rec.Body.String())
	}
	// handleAgentRun registers the run's cancel func before it starts the loop goroutine.
	p.runCancelsMu.Lock()
	started := len(p.runCancels)
	p.runCancelsMu.Unlock()
	if started != 0 {
		t.Fatalf("agent loop started for %d run(s), want none", started)
	}
	select {
	case <-llmCalled:
		t.Fatal("the LLM must not be called when the fields fail to render")
	default:
	}
}
