package agent

import (
	"strings"
	"testing"
)

func TestBuildContextWindow(t *testing.T) {
	messages := make([]Message, 20)
	for i := range messages {
		messages[i] = Message{Role: "user", Content: "msg"}
	}

	result := BuildContextWindow("system prompt", messages, 5)

	// system prompt + last 5 messages
	if len(result) != 6 {
		t.Fatalf("expected 6 messages, got %d", len(result))
	}
	if result[0].Role != "system" {
		t.Errorf("first message should be system, got %q", result[0].Role)
	}
}

func TestBuildContextWindow_ShortConversation(t *testing.T) {
	messages := []Message{
		{Role: "user", Content: "hello"},
		{Role: "assistant", Content: "hi"},
	}

	result := BuildContextWindow("sys", messages, 10)
	if len(result) != 3 { // system + 2 messages
		t.Fatalf("expected 3 messages, got %d", len(result))
	}
}

func TestTrimMessagesToTokenLimit(t *testing.T) {
	messages := []Message{
		{Role: "system", Content: "system prompt"},
		{Role: "user", Content: "hello"},
		{Role: "assistant", Content: "world"},
	}

	// Large limit — no trimming
	result := TrimMessagesToTokenLimit(messages, nil, 100_000, ContextLimits{})
	if len(result) != 3 {
		t.Fatalf("expected 3 messages (no trim), got %d", len(result))
	}
}

func TestTrimMessagesToTokenLimit_DropsOldMessages(t *testing.T) {
	messages := []Message{
		{Role: "system", Content: "sys"},
		{Role: "user", Content: strings.Repeat("a", 40000)},      // ~10000 tokens
		{Role: "assistant", Content: strings.Repeat("b", 40000)}, // ~10000 tokens
		{Role: "user", Content: "recent"},                        // small
	}

	// Very tight limit — should keep system + last message
	result := TrimMessagesToTokenLimit(messages, nil, 2000, ContextLimits{})
	if len(result) < 2 {
		t.Fatalf("expected at least 2 messages (system+last), got %d", len(result))
	}
	if result[0].Role != "system" {
		t.Errorf("first message should be system, got %q", result[0].Role)
	}
	if !hasTruncationNotice(result) {
		t.Errorf("expected truncation notice after system prompt, got %+v", result)
	}
}

func TestTrimMessagesToTokenLimit_TruncationNoticeIsIdempotent(t *testing.T) {
	messages := []Message{
		{Role: "system", Content: "sys"},
		{Role: "user", Content: strings.Repeat("a", 40000)},
		{Role: "assistant", Content: strings.Repeat("b", 40000)},
		{Role: "user", Content: "recent"},
	}

	first := TrimMessagesToTokenLimit(messages, nil, 2000, ContextLimits{})
	second := TrimMessagesToTokenLimit(first, nil, 2000, ContextLimits{})

	count := 0
	for _, m := range second {
		if m.Role == "system" && strings.Contains(m.Content, TruncationMarker) {
			count++
		}
	}
	if count != 1 {
		t.Fatalf("expected exactly one truncation notice after re-trim, got %d (messages=%+v)", count, second)
	}
}

func TestTrimMessagesToTokenLimit_NoNoticeWhenNoDrop(t *testing.T) {
	messages := []Message{
		{Role: "system", Content: "sys"},
		{Role: "user", Content: "hello"},
		{Role: "assistant", Content: "world"},
	}
	result := TrimMessagesToTokenLimit(messages, nil, 100_000, ContextLimits{})
	if hasTruncationNotice(result) {
		t.Fatalf("did not expect truncation notice when nothing was dropped, got %+v", result)
	}
}

func TestSanitizeMessages(t *testing.T) {
	tests := []struct {
		name     string
		input    []Message
		expected int
	}{
		{
			name: "removes empty assistant",
			input: []Message{
				{Role: "user", Content: "hello"},
				{Role: "assistant", Content: ""},
				{Role: "user", Content: "world"},
			},
			expected: 2,
		},
		{
			name: "keeps assistant with content",
			input: []Message{
				{Role: "user", Content: "hello"},
				{Role: "assistant", Content: "I can help"},
				{Role: "user", Content: "thanks"},
			},
			expected: 3,
		},
		{
			name: "keeps assistant with tool calls",
			input: []Message{
				{Role: "user", Content: "query metrics"},
				{Role: "assistant", Content: "", ToolCalls: []ToolCall{
					{ID: "1", Type: "function", Function: FunctionCall{Name: "query_prometheus", Arguments: "{}"}},
				}},
			},
			expected: 2,
		},
		{
			name: "removes whitespace-only assistant",
			input: []Message{
				{Role: "user", Content: "hello"},
				{Role: "assistant", Content: "   \n\t  "},
				{Role: "user", Content: "world"},
			},
			expected: 2,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			result := sanitizeMessages(tt.input)
			if len(result) != tt.expected {
				t.Fatalf("expected %d messages, got %d", tt.expected, len(result))
			}
		})
	}
}

func TestBuildContextWindow_FiltersEmptyAssistant(t *testing.T) {
	messages := []Message{
		{Role: "user", Content: "hello"},
		{Role: "assistant", Content: ""},
		{Role: "user", Content: "retry"},
	}

	result := BuildContextWindow("sys", messages, 10)
	if len(result) != 3 {
		t.Fatalf("expected 3 messages, got %d", len(result))
	}
	for _, m := range result {
		if m.Role == "assistant" {
			t.Error("empty assistant message should have been filtered")
		}
	}
}

func toolCallMessage(assistantContent string, ids ...string) Message {
	tcs := make([]ToolCall, len(ids))
	for i, id := range ids {
		tcs[i] = ToolCall{ID: id, Type: "function", Function: FunctionCall{Name: "query_prometheus_" + id}}
	}
	return Message{Role: "assistant", Content: assistantContent, ToolCalls: tcs}
}

func toolResultMessage(id, content string) Message {
	return Message{Role: "tool", ToolCallID: id, Content: content}
}

func TestEstimateTokens(t *testing.T) {
	// ~4 chars per token
	if got := EstimateTokens("hello world!"); got < 2 || got > 5 {
		t.Errorf("EstimateTokens('hello world!') = %d, expected ~3", got)
	}
	if got := EstimateTokens(""); got != 0 {
		t.Errorf("EstimateTokens('') = %d, expected 0", got)
	}
}

// TestEstimateTokens_StructuredContentGetsTighterRatio guards against the
// Sept 2026 production trace where a single LLM call actually billed 291K
// prompt tokens while our own estimate thought it was under budget — the
// flat chars/4 ratio undercounts JSON-heavy tool results. Structured content
// must estimate to more tokens per byte than equivalent-length prose.
func TestEstimateTokens_StructuredContentGetsTighterRatio(t *testing.T) {
	prose := strings.Repeat("the quick brown fox jumps over lazy dogs ", 100)
	jsonish := strings.Repeat(`{"target_group":"tg-1","value":12345,"ts":"2026-09-01T00:00:00Z"},`, 100)

	proseTokensPerByte := float64(EstimateTokens(prose)) / float64(len(prose))
	jsonTokensPerByte := float64(EstimateTokens(jsonish)) / float64(len(jsonish))
	if jsonTokensPerByte <= proseTokensPerByte {
		t.Fatalf("expected structured content to estimate more tokens per byte than prose: json=%.4f prose=%.4f", jsonTokensPerByte, proseTokensPerByte)
	}
}

func TestClampMaxTotalTokens(t *testing.T) {
	tests := []struct {
		name string
		in   int
		want int
	}{
		{"zero falls back to default", 0, DefaultMaxTotalTokens},
		{"negative falls back to default", -1, DefaultMaxTotalTokens},
		{"value below ceiling is preserved", 64000, 64000},
		{"value at ceiling is preserved", 1000000, 1000000},
		{"value above ceiling is clamped", 1000001, MaxTotalTokensCeiling},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := clampMaxTotalTokens(tc.in); got != tc.want {
				t.Errorf("clampMaxTotalTokens(%d) = %d, want %d", tc.in, got, tc.want)
			}
		})
	}
}

func TestContextLimitsWithDefaults(t *testing.T) {
	limits := ContextLimits{}.withDefaults()
	if limits.ArtifactThresholdTokens != DefaultArtifactThresholdTokens ||
		limits.ArtifactPreviewTokens != DefaultArtifactPreviewTokens ||
		limits.ReadArtifactMaxTokens != DefaultReadArtifactMaxTokens {
		t.Fatalf("unexpected defaults: %+v", limits)
	}

	explicit := ContextLimits{ArtifactThresholdTokens: 1234, ArtifactPreviewTokens: 200, ReadArtifactMaxTokens: 300}.withDefaults()
	if explicit.ArtifactThresholdTokens != 1234 || explicit.ArtifactPreviewTokens != 200 || explicit.ReadArtifactMaxTokens != 300 {
		t.Fatalf("explicit values must survive: %+v", explicit)
	}
}
