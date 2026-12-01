package agent

import (
	"encoding/json"
	"math"
	"strings"
	"unicode"
)

// DefaultMaxTotalTokens was 128,000 until a production cost audit (Aug 2026)
// found the agent loop resending near-max-context on almost every iteration —
// with no prompt caching on the OpenAI-compat LLM transport, each iteration
// billed the full window from scratch. Halved to shrink that per-iteration
// cost; admins can still raise it via PluginSettings.MaxTotalTokens.
const DefaultMaxTotalTokens = 64_000
const defaultRecentMessageCount = 15
const systemMessageBuffer = 1000

// ContextLimits holds the admin-configurable artifact budgets: the token size
// at which a tool result is stored as an artifact instead of being kept in the
// context verbatim, the token budget of the preview that replaces it, and the
// cap on one read_artifact result. The zero value is valid — withDefaults
// resolves it to the package defaults, so callers that don't care keep working
// unchanged. The defaults themselves live next to the artifact code
// (DefaultArtifactThresholdTokens, DefaultArtifactPreviewTokens) and the read
// tool (DefaultReadArtifactMaxTokens).
type ContextLimits struct {
	ArtifactThresholdTokens int
	ArtifactPreviewTokens   int
	ReadArtifactMaxTokens   int
}

func (l ContextLimits) withDefaults() ContextLimits {
	if l.ArtifactThresholdTokens <= 0 {
		l.ArtifactThresholdTokens = DefaultArtifactThresholdTokens
	}
	if l.ArtifactPreviewTokens <= 0 {
		l.ArtifactPreviewTokens = DefaultArtifactPreviewTokens
	}
	if l.ReadArtifactMaxTokens <= 0 {
		l.ReadArtifactMaxTokens = DefaultReadArtifactMaxTokens
	}
	return l
}

// TruncationMarker is the prefix used to detect an existing truncation notice
// so repeated trims in the same run don't stack duplicates.
const TruncationMarker = "[NOTICE: Conversation history truncated."

// TruncationNotice is the synthetic system message injected after the main
// system prompt when TrimMessagesToTokenLimit drops messages from the front
// of the window, so the LLM knows prior context is gone and must re-query.
const TruncationNotice = TruncationMarker + " Earlier messages are no longer visible — re-query tools if you need prior data.]"

// structuredContentCharsPerToken and proseCharsPerToken bound EstimateTokens.
// A flat chars/4 ratio is tuned for English prose; dense structured content
// (JSON tool results, metric/label listings, dashboard payloads) packs more
// tokens per character because delimiters, quotes, and short numeric or
// identifier fields each cost close to a full token. A production trace
// (2026-09-01) showed a single LLM call actually billed 291K prompt tokens
// against an estimated-under-budget request, because the flat ratio let a
// context dominated by tool-result JSON through without triggering a trim
// early enough. Tool results are the dominant source of context growth, so
// undercounting them is what matters most.
const proseCharsPerToken = 4.0
const structuredContentCharsPerToken = 2.5

func EstimateTokens(text string) int {
	if text == "" {
		return 0
	}
	charsPerToken := proseCharsPerToken
	if looksStructured(text) {
		charsPerToken = structuredContentCharsPerToken
	}
	return int(math.Ceil(float64(len(text)) / charsPerToken))
}

// looksStructured reports whether text reads as dense structured data (JSON,
// metric/label output) rather than prose, using the fraction of letter
// characters as a proxy: prose is mostly letters, while structured data is
// dominated by punctuation, digits, and short quoted tokens.
func looksStructured(text string) bool {
	letters, total := 0, 0
	for _, r := range text {
		total++
		if unicode.IsLetter(r) {
			letters++
		}
	}
	if total == 0 {
		return false
	}
	return float64(letters)/float64(total) < 0.55
}

func estimateMessagesTokens(messages []Message, tools []OpenAITool) int {
	total := 0
	for _, m := range messages {
		total += EstimateTokens(m.Content)
		if m.ToolCallID != "" {
			total += 10
		}
		for _, tc := range m.ToolCalls {
			total += EstimateTokens(tc.Function.Arguments) + EstimateTokens(tc.Function.Name) + 10
		}
	}
	for _, t := range tools {
		b, _ := json.Marshal(t)
		total += EstimateTokens(string(b))
	}
	return total
}

func BuildContextWindow(systemPrompt string, allMessages []Message, recentCount int) []Message {
	if recentCount <= 0 {
		recentCount = defaultRecentMessageCount
	}

	ctx := make([]Message, 0, recentCount+2)
	ctx = append(ctx, Message{Role: "system", Content: systemPrompt})

	start := 0
	if len(allMessages) > recentCount {
		start = len(allMessages) - recentCount
	}
	ctx = append(ctx, allMessages[start:]...)

	return sanitizeMessages(ctx)
}

// sanitizeMessages drops empty assistant messages that appear when a user stops
// generation before any content streams back (OpenAI rejects these with 400).
func sanitizeMessages(messages []Message) []Message {
	out := make([]Message, 0, len(messages))
	for _, m := range messages {
		if m.Role == "assistant" && strings.TrimSpace(m.Content) == "" && len(m.ToolCalls) == 0 {
			continue
		}
		out = append(out, m)
	}
	return out
}

// TrimMessagesToTokenLimit drops old messages to fit the token budget and
// injects a one-shot truncation notice saying prior context is gone. Tool
// results are not trimmed here: a result above the artifact threshold is
// already stored and replaced by a preview at ingestion (see artifact.go), so
// the old per-tool trim passes are gone. The ContextLimits argument is kept
// for call-site compatibility and no longer affects trimming.
func TrimMessagesToTokenLimit(messages []Message, tools []OpenAITool, maxTokens int, _ ContextLimits) []Message {
	if maxTokens <= 0 {
		maxTokens = DefaultMaxTotalTokens
	}
	maxTokens = clampMaxTotalTokens(maxTokens)

	if estimateMessagesTokens(messages, tools) <= maxTokens {
		return messages
	}

	var systemMsg *Message
	nonSystem := messages
	if len(messages) > 0 && messages[0].Role == "system" {
		systemMsg = &messages[0]
		nonSystem = messages[1:]
	}

	target := maxTokens - systemMessageBuffer

	for i := 0; i < len(nonSystem); i++ {
		// Orphaned tool results cause 400s from OpenAI without a preceding assistant+tool_calls.
		if nonSystem[i].Role == "tool" {
			continue
		}
		candidate := nonSystem[i:]
		test := assembleWithTruncationNotice(systemMsg, candidate, i > 0)
		if estimateMessagesTokens(test, tools) <= target {
			return test
		}
	}

	// Fallback: keep system prompt and only the last non-system message. This drops
	// everything in between, so always mark the history as truncated.
	tail := []Message{}
	if len(nonSystem) > 0 {
		tail = append(tail, nonSystem[len(nonSystem)-1])
	}
	return assembleWithTruncationNotice(systemMsg, tail, len(nonSystem) > 1)
}

// assembleWithTruncationNotice prepends the system prompt followed by a one-shot
// truncation notice (only when messages were dropped and none is already present)
// in front of the trimmed tail. Idempotent — if the tail already contains the
// marker, no duplicate is added.
func assembleWithTruncationNotice(system *Message, tail []Message, dropped bool) []Message {
	out := make([]Message, 0, len(tail)+2)
	if system != nil {
		out = append(out, *system)
	}
	if dropped && !hasTruncationNotice(tail) {
		out = append(out, Message{Role: "system", Content: TruncationNotice})
	}
	out = append(out, tail...)
	return out
}

func hasTruncationNotice(messages []Message) bool {
	for _, m := range messages {
		if m.Role == "system" && strings.Contains(m.Content, TruncationMarker) {
			return true
		}
	}
	return false
}

// ingestionTruncationNotice tells the model a result was cut on arrival and
// how to get a smaller one, instead of re-running the same oversized query.
// The artifact path uses it only when a result is too large to store at all.
const ingestionTruncationNotice = "\n[NOTICE: result truncated to %d of %d chars. Narrow the query (label filters, topk, aggregation, shorter range or larger step) instead of re-running it.]"

// MaxTotalTokensCeiling bounds the admin-configurable MaxTotalTokens at the
// largest context window the supported models expose. Provisioning or the HTTP
// API can set a larger value; the runtime clamps down to this ceiling so an
// oversized window produces context-length errors at the provider.
const MaxTotalTokensCeiling = 1_000_000

// clampMaxTotalTokens resolves a raw MaxTotalTokens value to a usable budget:
// non-positive falls back to DefaultMaxTotalTokens, and anything above
// MaxTotalTokensCeiling is clamped to the ceiling.
func clampMaxTotalTokens(n int) int {
	if n <= 0 {
		return DefaultMaxTotalTokens
	}
	if n > MaxTotalTokensCeiling {
		return MaxTotalTokensCeiling
	}
	return n
}
