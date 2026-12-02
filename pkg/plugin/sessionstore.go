package plugin

import (
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/grafana/grafana-plugin-sdk-go/backend/log"
)

type SessionMessage struct {
	Role       string          `json:"role"`
	Content    string          `json:"content"`
	ToolCalls  json.RawMessage `json:"toolCalls,omitempty"`
	PageRefs   json.RawMessage `json:"pageRefs,omitempty"`
	TokenUsage json.RawMessage `json:"tokenUsage,omitempty"`
	// Evidence, FinalReport, Skills, DiscoveredTools and Approvals are stored
	// so a reloaded session renders the same answer chrome and evidence canvas
	// as the live run. They are opaque JSON to the store.
	Evidence        json.RawMessage `json:"evidence,omitempty"`
	FinalReport     json.RawMessage `json:"finalReport,omitempty"`
	Skills          json.RawMessage `json:"skills,omitempty"`
	DiscoveredTools json.RawMessage `json:"discoveredTools,omitempty"`
	Approvals       json.RawMessage `json:"approvals,omitempty"`
	Error           string          `json:"error,omitempty"`
}

type ChatSession struct {
	ID           string           `json:"id"`
	Title        string           `json:"title"`
	Messages     []SessionMessage `json:"messages"`
	Summary      string           `json:"summary,omitempty"`
	CreatedAt    time.Time        `json:"createdAt"`
	UpdatedAt    time.Time        `json:"updatedAt"`
	MessageCount int              `json:"messageCount"`
	ActiveRunID  string           `json:"activeRunId,omitempty"`
	Model        string           `json:"model,omitempty"`
	// Pinned and Archived are user-local organisation flags for the session rail.
	Pinned   bool `json:"pinned,omitempty"`
	Archived bool `json:"archived,omitempty"`
	// ConversationType marks sessions created by the workflow runner as
	// "workflow"; Workflow names the workflow that created them.
	ConversationType string `json:"conversationType,omitempty"`
	Workflow         string `json:"workflow,omitempty"`
	UserID           int64  `json:"-"`
	OrgID            int64  `json:"-"`

	// Usage stats, accumulated from each completed agent run's DoneEvent.
	// Runs are TTL'd out of Redis after RunMaxAge, so these must be
	// incremented on-write (see IncrementStats) rather than computed by
	// summing historical runs.
	RunCount         int   `json:"runCount"`
	TotalIterations  int   `json:"totalIterations"`
	ToolCallCount    int   `json:"toolCallCount"`
	PromptTokens     int64 `json:"promptTokens"`
	CompletionTokens int64 `json:"completionTokens"`
	TotalTokens      int64 `json:"totalTokens"`
}

// CancelledRunMarker explains a transcript whose run stopped before it
// answered. The live client renders the same text on abort; persisting it means
// a reload or a shared view does not read as a hung conversation.
const CancelledRunMarker = "*[Generation stopped]*"

// withCancelledMarker labels an assistant message left empty by a cancelled
// run. A message that already has content (partial prose) keeps it.
func withCancelledMarker(msg SessionMessage, cancelled bool) SessionMessage {
	if !cancelled || strings.TrimSpace(msg.Content) != "" {
		return msg
	}
	msg.Content = CancelledRunMarker
	return msg
}

// SessionStatsDelta carries the per-run increments applied to a session's
// cumulative usage stats when an agent run finishes.
type SessionStatsDelta struct {
	RunCount         int
	TotalIterations  int
	ToolCallCount    int
	PromptTokens     int64
	CompletionTokens int64
	TotalTokens      int64
}

type SessionMetadata struct {
	ID           string    `json:"id"`
	Title        string    `json:"title"`
	CreatedAt    time.Time `json:"createdAt"`
	UpdatedAt    time.Time `json:"updatedAt"`
	MessageCount int       `json:"messageCount"`
	ActiveRunID  string    `json:"activeRunId,omitempty"`
	Model        string    `json:"model,omitempty"`
	Pinned       bool      `json:"pinned,omitempty"`
	Archived     bool      `json:"archived,omitempty"`
}

type SessionUpdate struct {
	Messages []SessionMessage `json:"messages,omitempty"`
	Title    *string          `json:"title,omitempty"`
	Summary  *string          `json:"summary,omitempty"`
	Pinned   *bool            `json:"pinned,omitempty"`
	Archived *bool            `json:"archived,omitempty"`
	Model    *string          `json:"model,omitempty"`
	// ConversationType and Workflow tag sessions created by the workflow
	// runner (see workflow_session.go); interactive sessions never set them.
	ConversationType *string `json:"conversationType,omitempty"`
	Workflow         *string `json:"workflow,omitempty"`
}

type SessionStoreInterface interface {
	CreateSession(userID, orgID int64, title string, messages []SessionMessage) (*ChatSession, error)
	GetSession(sessionID string, userID, orgID int64) (*ChatSession, error)
	ListSessions(userID, orgID int64) ([]SessionMetadata, error)
	UpdateSession(sessionID string, userID, orgID int64, update SessionUpdate) error
	AppendMessages(sessionID string, userID, orgID int64, messages []SessionMessage) error
	DeleteSession(sessionID string, userID, orgID int64) error
	DeleteAllSessions(userID, orgID int64) error
	GetCurrentSessionID(userID, orgID int64) (string, error)
	SetCurrentSessionID(userID, orgID int64, sessionID string) error
	ClearCurrentSessionID(userID, orgID int64) error
	SetActiveRunID(sessionID string, userID, orgID int64, runID string) error
	ClearActiveRunID(sessionID string, userID, orgID int64) error
	IncrementStats(sessionID string, userID, orgID int64, delta SessionStatsDelta) error
	// CleanupOld removes sessions past the store's configured retention
	// window. Redis-backed stores expire sessions natively (see
	// NewRedisSessionStore) and implement this as a no-op.
	CleanupOld()
}

func sessionOwnerKey(userID, orgID int64) string {
	return fmt.Sprintf("%d:%d", userID, orgID)
}

func generateSessionTitle(messages []SessionMessage) string {
	for _, m := range messages {
		if m.Role == "user" && m.Content != "" {
			content := m.Content
			if len(content) > 60 {
				return content[:60] + "..."
			}
			return content
		}
	}
	return "New Conversation"
}

type SessionStore struct {
	mu         sync.RWMutex
	sessions   map[string]*ChatSession        // sessionID -> session
	userIdx    map[string]map[string]struct{} // ownerKey -> set of sessionIDs
	current    map[string]string              // ownerKey -> current sessionID
	logger     log.Logger
	sessionTTL time.Duration
}

func NewSessionStore(logger log.Logger, sessionTTL time.Duration) *SessionStore {
	return &SessionStore{
		sessions:   make(map[string]*ChatSession),
		userIdx:    make(map[string]map[string]struct{}),
		current:    make(map[string]string),
		logger:     logger,
		sessionTTL: sessionTTL,
	}
}

func (s *SessionStore) CreateSession(userID, orgID int64, title string, messages []SessionMessage) (*ChatSession, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	ownerKey := sessionOwnerKey(userID, orgID)

	id, err := generateShareID()
	if err != nil {
		return nil, fmt.Errorf("failed to generate session ID: %w", err)
	}

	if title == "" {
		title = generateSessionTitle(messages)
	}

	now := time.Now()
	session := &ChatSession{
		ID:           id,
		Title:        title,
		Messages:     messages,
		Summary:      "",
		CreatedAt:    now,
		UpdatedAt:    now,
		MessageCount: len(messages),
		UserID:       userID,
		OrgID:        orgID,
	}

	s.sessions[id] = session
	if s.userIdx[ownerKey] == nil {
		s.userIdx[ownerKey] = make(map[string]struct{})
	}
	s.userIdx[ownerKey][id] = struct{}{}

	return session, nil
}

func (s *SessionStore) GetSession(sessionID string, userID, orgID int64) (*ChatSession, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	session, exists := s.sessions[sessionID]
	if !exists {
		return nil, fmt.Errorf("session not found")
	}
	if session.UserID != userID || session.OrgID != orgID {
		return nil, fmt.Errorf("session not found")
	}

	copied := *session
	copied.Messages = make([]SessionMessage, len(session.Messages))
	copy(copied.Messages, session.Messages)
	return &copied, nil
}

func (s *SessionStore) ListSessions(userID, orgID int64) ([]SessionMetadata, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	ownerKey := sessionOwnerKey(userID, orgID)
	idx := s.userIdx[ownerKey]

	result := make([]SessionMetadata, 0, len(idx))
	for id := range idx {
		sess := s.sessions[id]
		if sess == nil {
			continue
		}
		result = append(result, SessionMetadata{
			ID:           sess.ID,
			Title:        sess.Title,
			CreatedAt:    sess.CreatedAt,
			UpdatedAt:    sess.UpdatedAt,
			MessageCount: sess.MessageCount,
			ActiveRunID:  sess.ActiveRunID,
			Model:        sess.Model,
			Pinned:       sess.Pinned,
			Archived:     sess.Archived,
		})
	}

	sort.Slice(result, func(i, j int) bool {
		return result[i].UpdatedAt.After(result[j].UpdatedAt)
	})

	return result, nil
}

func (s *SessionStore) UpdateSession(sessionID string, userID, orgID int64, update SessionUpdate) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	session, exists := s.sessions[sessionID]
	if !exists {
		return fmt.Errorf("session not found")
	}
	if session.UserID != userID || session.OrgID != orgID {
		return fmt.Errorf("session not found")
	}

	if update.Messages != nil {
		session.Messages = update.Messages
		session.MessageCount = len(update.Messages)
	}
	if update.Title != nil {
		session.Title = *update.Title
	}
	if update.Summary != nil {
		session.Summary = *update.Summary
	}
	if update.Model != nil {
		session.Model = *update.Model
	}
	if update.Pinned != nil {
		session.Pinned = *update.Pinned
	}
	if update.Archived != nil {
		session.Archived = *update.Archived
	}
	if update.ConversationType != nil {
		session.ConversationType = *update.ConversationType
	}
	if update.Workflow != nil {
		session.Workflow = *update.Workflow
	}
	session.UpdatedAt = time.Now()

	return nil
}

func (s *SessionStore) AppendMessages(sessionID string, userID, orgID int64, messages []SessionMessage) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	session, exists := s.sessions[sessionID]
	if !exists {
		return fmt.Errorf("session not found")
	}
	if session.UserID != userID || session.OrgID != orgID {
		return fmt.Errorf("session not found")
	}

	session.Messages = append(session.Messages, messages...)
	session.MessageCount = len(session.Messages)
	session.UpdatedAt = time.Now()

	return nil
}

func (s *SessionStore) DeleteSession(sessionID string, userID, orgID int64) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	session, exists := s.sessions[sessionID]
	if !exists {
		return fmt.Errorf("session not found")
	}
	if session.UserID != userID || session.OrgID != orgID {
		return fmt.Errorf("session not found")
	}

	ownerKey := sessionOwnerKey(userID, orgID)
	delete(s.sessions, sessionID)
	if idx, ok := s.userIdx[ownerKey]; ok {
		delete(idx, sessionID)
	}
	if s.current[ownerKey] == sessionID {
		delete(s.current, ownerKey)
	}

	return nil
}

func (s *SessionStore) DeleteAllSessions(userID, orgID int64) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	ownerKey := sessionOwnerKey(userID, orgID)
	idx := s.userIdx[ownerKey]
	for id := range idx {
		delete(s.sessions, id)
	}
	delete(s.userIdx, ownerKey)
	delete(s.current, ownerKey)

	return nil
}

func (s *SessionStore) GetCurrentSessionID(userID, orgID int64) (string, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	ownerKey := sessionOwnerKey(userID, orgID)
	id, ok := s.current[ownerKey]
	if !ok {
		return "", nil
	}
	return id, nil
}

func (s *SessionStore) SetCurrentSessionID(userID, orgID int64, sessionID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	session, exists := s.sessions[sessionID]
	if !exists || session.UserID != userID || session.OrgID != orgID {
		return fmt.Errorf("session not found")
	}

	ownerKey := sessionOwnerKey(userID, orgID)
	s.current[ownerKey] = sessionID
	return nil
}

func (s *SessionStore) ClearCurrentSessionID(userID, orgID int64) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	ownerKey := sessionOwnerKey(userID, orgID)
	delete(s.current, ownerKey)
	return nil
}

func (s *SessionStore) SetActiveRunID(sessionID string, userID, orgID int64, runID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	session, exists := s.sessions[sessionID]
	if !exists {
		return fmt.Errorf("session not found")
	}
	if session.UserID != userID || session.OrgID != orgID {
		return fmt.Errorf("session not found")
	}

	session.ActiveRunID = runID
	session.UpdatedAt = time.Now()
	return nil
}

func (s *SessionStore) ClearActiveRunID(sessionID string, userID, orgID int64) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	session, exists := s.sessions[sessionID]
	if !exists {
		return fmt.Errorf("session not found")
	}
	if session.UserID != userID || session.OrgID != orgID {
		return fmt.Errorf("session not found")
	}

	session.ActiveRunID = ""
	return nil
}

func (s *SessionStore) IncrementStats(sessionID string, userID, orgID int64, delta SessionStatsDelta) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	session, exists := s.sessions[sessionID]
	if !exists {
		return fmt.Errorf("session not found")
	}
	if session.UserID != userID || session.OrgID != orgID {
		return fmt.Errorf("session not found")
	}

	session.RunCount += delta.RunCount
	session.TotalIterations += delta.TotalIterations
	session.ToolCallCount += delta.ToolCallCount
	session.PromptTokens += delta.PromptTokens
	session.CompletionTokens += delta.CompletionTokens
	session.TotalTokens += delta.TotalTokens
	session.UpdatedAt = time.Now()

	return nil
}

func (s *SessionStore) CleanupOld() {
	if s.sessionTTL <= 0 {
		return
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	cutoff := time.Now().Add(-s.sessionTTL)
	for id, sess := range s.sessions {
		if sess.UpdatedAt.After(cutoff) {
			continue
		}
		ownerKey := sessionOwnerKey(sess.UserID, sess.OrgID)
		delete(s.sessions, id)
		if idx, ok := s.userIdx[ownerKey]; ok {
			delete(idx, id)
		}
		if s.current[ownerKey] == id {
			delete(s.current, ownerKey)
		}
	}
}
