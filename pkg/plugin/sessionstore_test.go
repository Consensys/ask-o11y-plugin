package plugin

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"consensys-asko11y-app/pkg/agent"
	"github.com/grafana/grafana-plugin-sdk-go/backend/log"
)

func newTestSessionStore() *SessionStore {
	return NewSessionStore(log.DefaultLogger, resolveTTLDays(0, DefaultSessionTTLDays))
}

func TestSessionStore_CreateAndGet(t *testing.T) {
	store := newTestSessionStore()

	msgs := []SessionMessage{{Role: "user", Content: "hello"}}
	session, err := store.CreateSession(1, 1, "", msgs)
	if err != nil {
		t.Fatalf("CreateSession failed: %v", err)
	}
	if session.ID == "" {
		t.Fatal("expected non-empty session ID")
	}
	if session.Title != "hello" {
		t.Fatalf("expected title 'hello', got %q", session.Title)
	}
	if session.MessageCount != 1 {
		t.Fatalf("expected 1 message, got %d", session.MessageCount)
	}

	got, err := store.GetSession(session.ID, 1, 1)
	if err != nil {
		t.Fatalf("GetSession failed: %v", err)
	}
	if got.ID != session.ID {
		t.Fatalf("ID mismatch: %q vs %q", got.ID, session.ID)
	}
}

func TestSessionStore_UserIsolation(t *testing.T) {
	store := newTestSessionStore()

	msgs := []SessionMessage{{Role: "user", Content: "hello"}}
	session, _ := store.CreateSession(1, 1, "", msgs)

	_, err := store.GetSession(session.ID, 2, 1)
	if err == nil {
		t.Fatal("expected error accessing another user's session")
	}
}

func TestSessionStore_OrgIsolation(t *testing.T) {
	store := newTestSessionStore()

	msgs := []SessionMessage{{Role: "user", Content: "hello"}}
	session, _ := store.CreateSession(1, 1, "", msgs)

	_, err := store.GetSession(session.ID, 1, 2)
	if err == nil {
		t.Fatal("expected error accessing session in different org")
	}
}

func TestSessionStore_ListSessions(t *testing.T) {
	store := newTestSessionStore()

	store.CreateSession(1, 1, "first", []SessionMessage{{Role: "user", Content: "a"}})
	time.Sleep(10 * time.Millisecond)
	store.CreateSession(1, 1, "second", []SessionMessage{{Role: "user", Content: "b"}})
	store.CreateSession(2, 1, "other user", []SessionMessage{{Role: "user", Content: "c"}})

	sessions, err := store.ListSessions(1, 1)
	if err != nil {
		t.Fatalf("ListSessions failed: %v", err)
	}
	if len(sessions) != 2 {
		t.Fatalf("expected 2 sessions, got %d", len(sessions))
	}
	// Should be sorted newest first
	if sessions[0].Title != "second" {
		t.Fatalf("expected newest first, got %q", sessions[0].Title)
	}
}

func TestSessionStore_UpdateSession(t *testing.T) {
	store := newTestSessionStore()

	msgs := []SessionMessage{{Role: "user", Content: "hello"}}
	session, _ := store.CreateSession(1, 1, "", msgs)

	newTitle := "updated title"
	newSummary := "a summary"
	model := "base"
	err := store.UpdateSession(session.ID, 1, 1, SessionUpdate{
		Title:   &newTitle,
		Summary: &newSummary,
		Model:   &model,
		Messages: []SessionMessage{
			{Role: "user", Content: "hello"},
			{Role: "assistant", Content: "hi there"},
		},
	})
	if err != nil {
		t.Fatalf("UpdateSession failed: %v", err)
	}

	got, _ := store.GetSession(session.ID, 1, 1)
	if got.Title != "updated title" {
		t.Fatalf("expected updated title, got %q", got.Title)
	}
	if got.Summary != "a summary" {
		t.Fatalf("expected summary, got %q", got.Summary)
	}
	if got.MessageCount != 2 {
		t.Fatalf("expected 2 messages, got %d", got.MessageCount)
	}
	if got.Model != "base" {
		t.Fatalf("expected model base, got %q", got.Model)
	}

	sessions, err := store.ListSessions(1, 1)
	if err != nil {
		t.Fatalf("ListSessions failed: %v", err)
	}
	if len(sessions) != 1 || sessions[0].Model != "base" {
		t.Fatalf("expected listed session model base, got %+v", sessions)
	}
}

func TestSessionStore_AppendMessages(t *testing.T) {
	store := newTestSessionStore()

	msgs := []SessionMessage{{Role: "user", Content: "hello"}}
	session, _ := store.CreateSession(1, 1, "", msgs)

	err := store.AppendMessages(session.ID, 1, 1, []SessionMessage{
		{Role: "assistant", Content: "hi"},
	})
	if err != nil {
		t.Fatalf("AppendMessages failed: %v", err)
	}

	got, _ := store.GetSession(session.ID, 1, 1)
	if got.MessageCount != 2 {
		t.Fatalf("expected 2 messages, got %d", got.MessageCount)
	}
}

func TestSessionStore_DeleteSession(t *testing.T) {
	store := newTestSessionStore()

	msgs := []SessionMessage{{Role: "user", Content: "hello"}}
	session, _ := store.CreateSession(1, 1, "", msgs)

	err := store.DeleteSession(session.ID, 1, 1)
	if err != nil {
		t.Fatalf("DeleteSession failed: %v", err)
	}

	_, err = store.GetSession(session.ID, 1, 1)
	if err == nil {
		t.Fatal("expected error after deletion")
	}
}

func TestSessionStore_DeleteAllSessions(t *testing.T) {
	store := newTestSessionStore()

	store.CreateSession(1, 1, "a", []SessionMessage{{Role: "user", Content: "a"}})
	store.CreateSession(1, 1, "b", []SessionMessage{{Role: "user", Content: "b"}})

	err := store.DeleteAllSessions(1, 1)
	if err != nil {
		t.Fatalf("DeleteAllSessions failed: %v", err)
	}

	sessions, _ := store.ListSessions(1, 1)
	if len(sessions) != 0 {
		t.Fatalf("expected 0 sessions, got %d", len(sessions))
	}
}

// TestSessionStore_NoCountEviction verifies sessions are no longer capped or
// evicted by count — retention is TTL-only (see TestSessionStore_CleanupOld),
// so active writers like NOC automation creating many sessions in a short
// window don't lose older-but-still-fresh ones.
func TestSessionStore_NoCountEviction(t *testing.T) {
	store := newTestSessionStore()

	const created = 75 // comfortably above the old 50-session cap
	for i := 0; i < created; i++ {
		if _, err := store.CreateSession(1, 1, "", []SessionMessage{{Role: "user", Content: "msg"}}); err != nil {
			t.Fatalf("CreateSession failed: %v", err)
		}
	}

	sessions, _ := store.ListSessions(1, 1)
	if len(sessions) != created {
		t.Fatalf("expected %d sessions, got %d", created, len(sessions))
	}
}

func TestSessionStore_CleanupOld(t *testing.T) {
	store := NewSessionStore(log.DefaultLogger, time.Hour)

	fresh, err := store.CreateSession(1, 1, "fresh", []SessionMessage{{Role: "user", Content: "msg"}})
	if err != nil {
		t.Fatalf("CreateSession failed: %v", err)
	}
	stale, err := store.CreateSession(1, 1, "stale", []SessionMessage{{Role: "user", Content: "msg"}})
	if err != nil {
		t.Fatalf("CreateSession failed: %v", err)
	}
	store.sessions[stale.ID].UpdatedAt = time.Now().Add(-2 * time.Hour)

	store.CleanupOld()

	if _, err := store.GetSession(fresh.ID, 1, 1); err != nil {
		t.Fatalf("expected fresh session to survive cleanup: %v", err)
	}
	if _, err := store.GetSession(stale.ID, 1, 1); err == nil {
		t.Fatalf("expected stale session to be removed by cleanup")
	}
}

func TestSessionStore_CurrentSession(t *testing.T) {
	store := newTestSessionStore()

	session, _ := store.CreateSession(1, 1, "", []SessionMessage{{Role: "user", Content: "hello"}})

	id, _ := store.GetCurrentSessionID(1, 1)
	if id != "" {
		t.Fatalf("expected empty current session, got %q", id)
	}

	err := store.SetCurrentSessionID(1, 1, session.ID)
	if err != nil {
		t.Fatalf("SetCurrentSessionID failed: %v", err)
	}

	id, _ = store.GetCurrentSessionID(1, 1)
	if id != session.ID {
		t.Fatalf("expected %q, got %q", session.ID, id)
	}

	store.ClearCurrentSessionID(1, 1)
	id, _ = store.GetCurrentSessionID(1, 1)
	if id != "" {
		t.Fatalf("expected empty after clear, got %q", id)
	}
}

func TestSessionStore_ActiveRunID(t *testing.T) {
	store := newTestSessionStore()

	session, _ := store.CreateSession(1, 1, "", []SessionMessage{{Role: "user", Content: "hello"}})

	err := store.SetActiveRunID(session.ID, 1, 1, "run-123")
	if err != nil {
		t.Fatalf("SetActiveRunID failed: %v", err)
	}

	got, _ := store.GetSession(session.ID, 1, 1)
	if got.ActiveRunID != "run-123" {
		t.Fatalf("expected run-123, got %q", got.ActiveRunID)
	}

	err = store.ClearActiveRunID(session.ID, 1, 1)
	if err != nil {
		t.Fatalf("ClearActiveRunID failed: %v", err)
	}

	got, _ = store.GetSession(session.ID, 1, 1)
	if got.ActiveRunID != "" {
		t.Fatalf("expected empty after clear, got %q", got.ActiveRunID)
	}
}

func TestSessionStore_IncrementStats(t *testing.T) {
	store := newTestSessionStore()

	session, _ := store.CreateSession(1, 1, "", []SessionMessage{{Role: "user", Content: "hello"}})

	delta := SessionStatsDelta{
		RunCount: 1, TotalIterations: 3, ToolCallCount: 2,
		PromptTokens: 100, CompletionTokens: 20, TotalTokens: 120,
	}
	if err := store.IncrementStats(session.ID, 1, 1, delta); err != nil {
		t.Fatalf("IncrementStats failed: %v", err)
	}
	// A second run's worth of stats should accumulate, not overwrite.
	if err := store.IncrementStats(session.ID, 1, 1, delta); err != nil {
		t.Fatalf("IncrementStats (second call) failed: %v", err)
	}

	got, err := store.GetSession(session.ID, 1, 1)
	if err != nil {
		t.Fatalf("GetSession failed: %v", err)
	}
	if got.RunCount != 2 || got.TotalIterations != 6 || got.ToolCallCount != 4 {
		t.Fatalf("unexpected accumulated counts: %+v", got)
	}
	if got.PromptTokens != 200 || got.CompletionTokens != 40 || got.TotalTokens != 240 {
		t.Fatalf("unexpected accumulated tokens: %+v", got)
	}
}

func TestSessionStore_IncrementStats_WrongOwner(t *testing.T) {
	store := newTestSessionStore()

	session, _ := store.CreateSession(1, 1, "", []SessionMessage{{Role: "user", Content: "hello"}})

	if err := store.IncrementStats(session.ID, 2, 1, SessionStatsDelta{RunCount: 1}); err == nil {
		t.Fatal("expected error incrementing stats for another user's session")
	}
}

func TestSessionStore_TitleGeneration(t *testing.T) {
	store := newTestSessionStore()

	session, _ := store.CreateSession(1, 1, "", []SessionMessage{
		{Role: "assistant", Content: "welcome"},
		{Role: "user", Content: "What is the meaning of life?"},
	})

	if session.Title != "What is the meaning of life?" {
		t.Fatalf("expected title from first user message, got %q", session.Title)
	}
}

func TestSessionStore_ExplicitTitle(t *testing.T) {
	store := newTestSessionStore()

	session, _ := store.CreateSession(1, 1, "My Title", []SessionMessage{
		{Role: "user", Content: "hello"},
	})

	if session.Title != "My Title" {
		t.Fatalf("expected explicit title, got %q", session.Title)
	}
}

func TestSessionStore_DeleteClearsCurrentSession(t *testing.T) {
	store := newTestSessionStore()

	session, _ := store.CreateSession(1, 1, "", []SessionMessage{{Role: "user", Content: "hello"}})
	store.SetCurrentSessionID(1, 1, session.ID)

	store.DeleteSession(session.ID, 1, 1)

	id, _ := store.GetCurrentSessionID(1, 1)
	if id != "" {
		t.Fatalf("expected empty current session after deleting it, got %q", id)
	}
}

func TestSessionStore_PinAndArchive(t *testing.T) {
	store := newTestSessionStore()

	session, _ := store.CreateSession(1, 1, "pinned later", []SessionMessage{{Role: "user", Content: "hello"}})

	pinned := true
	if err := store.UpdateSession(session.ID, 1, 1, SessionUpdate{Pinned: &pinned}); err != nil {
		t.Fatalf("pin failed: %v", err)
	}
	got, _ := store.GetSession(session.ID, 1, 1)
	if !got.Pinned {
		t.Fatal("pinned flag was not persisted")
	}
	if got.Archived {
		t.Fatal("archive flag changed when only pin was set")
	}

	archived := true
	if err := store.UpdateSession(session.ID, 1, 1, SessionUpdate{Archived: &archived}); err != nil {
		t.Fatalf("archive failed: %v", err)
	}
	listed, _ := store.ListSessions(1, 1)
	if len(listed) != 1 || !listed[0].Archived || !listed[0].Pinned {
		t.Fatalf("listed metadata = %+v, want pinned and archived", listed)
	}

	unpinned := false
	_ = store.UpdateSession(session.ID, 1, 1, SessionUpdate{Pinned: &unpinned})
	got, _ = store.GetSession(session.ID, 1, 1)
	if got.Pinned {
		t.Fatal("unpin failed")
	}
	if !got.Archived {
		t.Fatal("a nil Archived must leave the archive flag unchanged")
	}
}

func TestSessionStore_KeepsEvidenceAndFinalReport(t *testing.T) {
	store := newTestSessionStore()

	session, _ := store.CreateSession(1, 1, "rich messages", []SessionMessage{{Role: "user", Content: "investigate"}})

	messages := []SessionMessage{
		{Role: "user", Content: "investigate"},
		{
			Role:        "assistant",
			Content:     "the pool is saturated",
			Evidence:    json.RawMessage(`[{"id":"e1","title":"p95 latency","summary":"rose to 1.9s"}]`),
			FinalReport: json.RawMessage(`{"verdict":"pool saturation","summary":"the pool is saturated"}`),
			Skills:      json.RawMessage(`[{"name":"investigating-alerts"}]`),
		},
	}

	if err := store.UpdateSession(session.ID, 1, 1, SessionUpdate{Messages: messages}); err != nil {
		t.Fatalf("update failed: %v", err)
	}

	got, err := store.GetSession(session.ID, 1, 1)
	if err != nil {
		t.Fatalf("get failed: %v", err)
	}
	if len(got.Messages) != 2 {
		t.Fatalf("messages = %d, want 2", len(got.Messages))
	}

	assistant := got.Messages[1]
	if len(assistant.Evidence) == 0 || !strings.Contains(string(assistant.Evidence), "p95 latency") {
		t.Fatalf("evidence not persisted: %s", assistant.Evidence)
	}
	if len(assistant.FinalReport) == 0 || !strings.Contains(string(assistant.FinalReport), "pool saturation") {
		t.Fatalf("final report not persisted: %s", assistant.FinalReport)
	}
	if len(assistant.Skills) == 0 || !strings.Contains(string(assistant.Skills), "investigating-alerts") {
		t.Fatalf("skills not persisted: %s", assistant.Skills)
	}
}

func TestReconstructAssistantMessageKeepsEvidenceAndReport(t *testing.T) {
	events := []agent.SSEEvent{
		{Type: "evidence", Data: agent.EvidenceEvent{ID: "e1", Title: "p95 latency", Summary: "rose to 1.9s"}},
		{Type: "content", Data: agent.ContentEvent{Content: "the pool is saturated"}},
		{Type: "final_report", Data: agent.FinalReportEvent{Verdict: "pool saturation", Summary: "the pool is saturated", Confidence: "high"}},
	}

	msg := reconstructAssistantMessage(events)

	if !strings.Contains(string(msg.Evidence), "p95 latency") {
		t.Fatalf("evidence not captured: %s", msg.Evidence)
	}
	if !strings.Contains(string(msg.FinalReport), "pool saturation") {
		t.Fatalf("final report not captured: %s", msg.FinalReport)
	}
	if !strings.Contains(string(msg.FinalReport), `"confidence":"high"`) {
		t.Fatalf("report fields lost: %s", msg.FinalReport)
	}
}

func TestWithCancelledMarker(t *testing.T) {
	empty := withCancelledMarker(SessionMessage{Role: "assistant"}, true)
	if empty.Content != CancelledRunMarker {
		t.Fatalf("cancelled empty message = %q, want the marker", empty.Content)
	}

	partial := withCancelledMarker(SessionMessage{Role: "assistant", Content: "Half an answer"}, true)
	if partial.Content != "Half an answer" {
		t.Fatalf("partial content was overwritten: %q", partial.Content)
	}

	done := withCancelledMarker(SessionMessage{Role: "assistant"}, false)
	if done.Content != "" {
		t.Fatalf("completed message must stay unmarked, got %q", done.Content)
	}
}
