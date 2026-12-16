package agent

import (
	"context"
	"encoding/json"
)

type Message struct {
	Role       string     `json:"role"`
	Content    string     `json:"content,omitempty"`
	ToolCalls  []ToolCall `json:"tool_calls,omitempty"`
	ToolCallID string     `json:"tool_call_id,omitempty"`
}

type ToolCall struct {
	ID       string       `json:"id"`
	Type     string       `json:"type"`
	Function FunctionCall `json:"function"`
}

type FunctionCall struct {
	Name      string `json:"name"`
	Arguments string `json:"arguments"`
}

type OpenAITool struct {
	Type     string         `json:"type"`
	Function OpenAIFunction `json:"function"`
}

type OpenAIFunction struct {
	Name        string                 `json:"name"`
	Description string                 `json:"description,omitempty"`
	Parameters  map[string]interface{} `json:"parameters,omitempty"`
}

type ChatCompletionRequest struct {
	Model               string         `json:"model,omitempty"`
	Messages            []Message      `json:"messages"`
	Tools               []OpenAITool   `json:"tools,omitempty"`
	Stream              bool           `json:"stream,omitempty"`
	StreamOptions       *StreamOptions `json:"stream_options,omitempty"`
	MaxCompletionTokens int            `json:"max_completion_tokens,omitempty"`
	// ReasoningEffort is forwarded to grafana-llm-app as reasoning_effort. The
	// app passes it through to the provider, which maps it to its own thinking
	// budget (OpenAI low/medium/high, LiteLLM for Gemini and others). Providers
	// without a reasoning budget ignore it.
	ReasoningEffort string `json:"reasoning_effort,omitempty"`
	// ExtraFields are admin-configured body fields (llmRequestFields); the
	// plugin rejects names that collide with the fields above.
	ExtraFields map[string]any `json:"-"`
}

func (r ChatCompletionRequest) MarshalJSON() ([]byte, error) {
	type plain ChatCompletionRequest
	b, err := json.Marshal(plain(r))
	if err != nil || len(r.ExtraFields) == 0 {
		return b, err
	}
	var m map[string]json.RawMessage
	if err := json.Unmarshal(b, &m); err != nil {
		return nil, err
	}
	for k, v := range r.ExtraFields {
		if _, exists := m[k]; exists {
			continue
		}
		raw, err := json.Marshal(v)
		if err != nil {
			return nil, err
		}
		m[k] = raw
	}
	return json.Marshal(m)
}

// StreamOptions.IncludeUsage requests a final usage-bearing chunk on an
// OpenAI-compatible streaming response — without it, providers omit token
// counts entirely from the stream.
type StreamOptions struct {
	IncludeUsage bool `json:"include_usage"`
}

type ChatCompletionResponse struct {
	ID      string   `json:"id"`
	Choices []Choice `json:"choices"`
	Usage   *Usage   `json:"usage,omitempty"`
}

type Choice struct {
	Index        int     `json:"index"`
	Message      Message `json:"message"`
	FinishReason string  `json:"finish_reason"`
}

type Usage struct {
	PromptTokens     int `json:"prompt_tokens"`
	CompletionTokens int `json:"completion_tokens"`
	TotalTokens      int `json:"total_tokens"`
}

type SSEEvent struct {
	Type     string      `json:"type"`
	Data     interface{} `json:"data"`
	Sequence int64       `json:"sequence"`
}

type ContentEvent struct {
	Content string `json:"content"`
}

type ToolCallStartEvent struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Arguments string `json:"arguments"`
}

type ToolCallResultEvent struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Content string `json:"content"`
	IsError bool   `json:"isError"`
	// ErrorKind classifies a failed tool call so the UI can show a different
	// treatment for transport outages vs tool-layer errors. Empty on success.
	// Values: "transport" | "tool" | "protocol" | "".
	ErrorKind string `json:"errorKind,omitempty"`
}

type EvidenceEvent struct {
	ID            string `json:"id"`
	Title         string `json:"title"`
	Summary       string `json:"summary"`
	Source        string `json:"source,omitempty"`
	ToolName      string `json:"toolName,omitempty"`
	Query         string `json:"query,omitempty"`
	DatasourceUID string `json:"datasourceUid,omitempty"`
	TimeRange     string `json:"timeRange,omitempty"`
}

type ApprovalRequestEvent struct {
	ApprovalID string `json:"approvalId"`
	ToolCallID string `json:"toolCallId"`
	ToolName   string `json:"toolName"`
	Risk       string `json:"risk"`
	Reason     string `json:"reason"`
	Arguments  string `json:"arguments"`
}

type ApprovalResolvedEvent struct {
	ApprovalID string `json:"approvalId"`
	Decision   string `json:"decision"`
	Comment    string `json:"comment,omitempty"`
	ResolvedAt string `json:"resolvedAt,omitempty"`
}

type FinalReportHypothesis struct {
	Rank            int      `json:"rank"`
	Component       string   `json:"component"`
	FaultType       string   `json:"faultType"`
	Confidence      string   `json:"confidence,omitempty"`
	EvidenceIDs     []string `json:"evidenceIds,omitempty"`
	PropagationPath []string `json:"propagationPath,omitempty"`
	FirstSeen       string   `json:"firstSeen,omitempty"`
}

// FinalReportValidation records the outcome of the structured-report checks
// (see report.go): evidence IDs grounded in non-error tool calls, firstSeen
// timestamps parseable, and propagation paths consistent with the prefetched
// service topology. Warnings name each failed check.
type FinalReportValidation struct {
	EvidenceGrounded   bool     `json:"evidenceGrounded"`
	TemporalOK         bool     `json:"temporalOk"`
	TopologyConsistent bool     `json:"topologyConsistent"`
	Warnings           []string `json:"warnings,omitempty"`
	Repaired           bool     `json:"repaired,omitempty"`
}

type FinalReportEvent struct {
	Verdict     string                  `json:"verdict,omitempty"`
	Confidence  string                  `json:"confidence,omitempty"`
	Summary     string                  `json:"summary"`
	EvidenceIDs []string                `json:"evidenceIds,omitempty"`
	Gaps        []string                `json:"gaps,omitempty"`
	NextSteps   []string                `json:"nextSteps,omitempty"`
	Hypotheses  []FinalReportHypothesis `json:"hypotheses,omitempty"`
	Validation  *FinalReportValidation  `json:"validation,omitempty"`
}

// MCPUnavailableEvent is emitted at most once per run when enough distinct
// tool calls fail with a transport error that we can confidently tell the
// user MCP is unreachable — rather than letting the agent fabricate around
// missing data.
type MCPUnavailableEvent struct {
	Message string `json:"message"`
}

type ModelUsage struct {
	Model            string `json:"model"`            // "base" | "large"
	PromptTokens     int    `json:"promptTokens"`     // Input Tokens
	CompletionTokens int    `json:"completionTokens"` // Output Tokens
	TotalTokens      int    `json:"totalTokens"`
}

type DoneEvent struct {
	TotalIterations  int                   `json:"totalIterations"`
	PromptTokens     int64                 `json:"promptTokens"`
	CompletionTokens int64                 `json:"completionTokens"`
	TotalTokens      int64                 `json:"totalTokens"`
	ToolCallCount    int                   `json:"toolCallCount"`
	UsageByModel     map[string]ModelUsage `json:"usageByModel,omitempty"`
	StallNudges      int                   `json:"stallNudges,omitempty"`
	ForcedFinal      bool                  `json:"forcedFinal,omitempty"`
}

// StallEvent is emitted when the repetition/stall guard intervenes: the
// model repeated earlier calls (kind "repetition"), made no progress for
// several iterations (kind "stalled"), or was forced to conclude (kind
// "forced_final"). The message is the same one-shot system directive the
// model received.
type StallEvent struct {
	Kind      string `json:"kind"`
	Iteration int    `json:"iteration"`
	Message   string `json:"message,omitempty"`
}

type ErrorEvent struct {
	Message    string `json:"message"`
	Code       string `json:"code,omitempty"`
	StatusCode int    `json:"statusCode,omitempty"`
	RequestID  string `json:"requestId,omitempty"`
	Retryable  bool   `json:"retryable,omitempty"`
}

type RunRequest struct {
	Message string `json:"message"`
	// AlertName is the short alert-rule name for investigation runs. API
	// callers that send a rich prompt (for example the NOC alert trigger)
	// set it here, so the prompt template quotes a name instead of the whole
	// message. Empty keeps the legacy behaviour: derive the name from
	// Message.
	AlertName string   `json:"alertName,omitempty"`
	Type      string   `json:"type,omitempty"`
	Skills    []string `json:"skills,omitempty"`
	// ReasoningEffort is "low", "medium" or "high"; empty leaves the provider
	// default.
	ReasoningEffort string `json:"reasoningEffort,omitempty"`
	SessionID       string `json:"sessionId,omitempty"`
	OrgName         string `json:"orgName,omitempty"`
	ScopeOrgID      string `json:"scopeOrgId,omitempty"`
}

// RunStartedSkill is one skill active for the run, surfaced in the
// run_started event so the UI can show skill chips on the message.
type RunStartedSkill struct {
	Name        string `json:"name"`
	Description string `json:"description"`
}

type RunStartedEvent struct {
	RunID     string            `json:"runId"`
	SessionID string            `json:"sessionId,omitempty"`
	Skills    []RunStartedSkill `json:"skills,omitempty"`
}

// SkillSpec is one catalog entry advertised to the model through the
// load_skill tool description and the system prompt's Available skills
// section (progressive-disclosure level 1: metadata only).
type SkillSpec struct {
	Name        string `json:"name"`
	Description string `json:"description"`
}

// SkillLoader loads a skill's instructions (or one of its reference files)
// for the internal load_skill tool. Implemented over the skills registry.
type SkillLoader func(ctx context.Context, skill, file string) (string, error)

func MarshalSSE(event SSEEvent) ([]byte, error) {
	data, err := json.Marshal(event)
	if err != nil {
		return nil, err
	}
	line := make([]byte, 0, len(data)+8)
	line = append(line, "data: "...)
	line = append(line, data...)
	line = append(line, '\n', '\n')
	return line, nil
}

type ApprovalWaitFunc func(context.Context) (ApprovalResolvedEvent, error)
type ApprovalRegistrar func(context.Context, ApprovalRequestEvent) (ApprovalWaitFunc, error)
type ApprovalGrantChecker func(context.Context, ApprovalRequestEvent) (bool, error)
