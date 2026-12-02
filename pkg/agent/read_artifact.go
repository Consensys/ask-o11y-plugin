package agent

import (
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"strings"
)

// readArtifactToolName is the internal (non-MCP) tool that reads a stored
// artifact. It is dispatched before MCP, bypasses RBAC by design (the run
// already produced the data), and is a meta-tool: its results are never
// evidence and never count as progress.
const readArtifactToolName = "read_artifact"

const (
	// DefaultReadArtifactMaxTokens bounds one read_artifact result unless the
	// caller raises it with limit.
	DefaultReadArtifactMaxTokens = 4000
	// readArtifactMaxTokensCeiling is the hard ceiling on limit, so one read
	// cannot pull a whole artifact back into context.
	readArtifactMaxTokensCeiling = 8000
)

// ReadArtifactArgs is the argument shape of the read_artifact tool. Limit is a
// token budget, not an item count.
type ReadArtifactArgs struct {
	ID    string `json:"id"`
	JQ    string `json:"jq,omitempty"`
	Limit int    `json:"limit,omitempty"`
}

// jqOpKind is one operation of the supported jq subset.
type jqOpKind int

const (
	jqIdentity jqOpKind = iota
	jqMember
	jqIndex
	jqSlice
	jqIterate
)

// jqOp is one step of a parsed expression.
type jqOp struct {
	kind    jqOpKind
	member  string
	index   int
	from    int
	hasFrom bool
	to      int
	hasTo   bool
}

// executeReadArtifact serves the internal read_artifact tool: it evaluates the
// supported jq subset against a stored artifact and returns a bounded part of
// it. Errors are returned as tool errors so the model can react to them.
func (a *AgentLoop) executeReadArtifact(tc ToolCall, req LoopRequest) (content string, isError bool, errorKind string) {
	var args ReadArtifactArgs
	if raw := strings.TrimSpace(tc.Function.Arguments); raw != "" {
		if err := json.Unmarshal([]byte(raw), &args); err != nil {
			return fmt.Sprintf("Invalid read_artifact arguments: %v", err), true, "tool"
		}
	}

	art, ok := req.artifacts.Get(args.ID)
	if !ok {
		return fmt.Sprintf("artifact %q not found. It may have been purged when the run exceeded its artifact budget; re-run the tool if you need the data.", args.ID), true, "tool"
	}

	ops, ok := parseJQ(args.JQ)
	if !ok {
		return fmt.Sprintf("unsupported jq expression %q: only .field, .[N], .[N:M], .[] and | are supported", args.JQ), true, "tool"
	}

	maxTokens := args.Limit
	if maxTokens <= 0 {
		maxTokens = DefaultReadArtifactMaxTokens
	}
	if maxTokens > readArtifactMaxTokensCeiling {
		maxTokens = readArtifactMaxTokensCeiling
	}

	var root any
	if err := json.Unmarshal(art.Raw, &root); err != nil {
		// Not JSON (raw log text): the expression still works on the string,
		// so .[N:M] pages through it.
		root = string(art.Raw)
	}

	values := evalJQOps(ops, root)
	out, shown := renderArtifactValues(values, maxTokens)
	if shown == 0 && len(values) > 0 {
		// Not even one item fits. Say how big it is and what the artifact looks
		// like, so the next call is a slice or a deeper path instead of a guess.
		cost := EstimateTokens(marshalCompact(values[0]))
		return fmt.Sprintf(
			"read_artifact result too large: the first item is about %d tokens, over the %d-token budget. %s. Use .[] to page an array, a slice (.[0:20]) or a deeper path (.field), or raise limit up to %d.",
			cost, maxTokens, artifactShapeHint(root), readArtifactMaxTokensCeiling,
		), true, "tool"
	}
	if shown < len(values) {
		out += fmt.Sprintf("\n[NOTICE: %d of %d items shown. Narrow the expression or set limit.]", shown, len(values))
	}
	if out == "" {
		return "No items matched the expression.", false, ""
	}
	return out, false, ""
}

// parseJQ parses the supported subset. Anything outside it returns ok=false:
// no functions, arithmetic, select, regex or map.
func parseJQ(expr string) ([]jqOp, bool) {
	expr = strings.TrimSpace(expr)
	if expr == "" {
		return []jqOp{{kind: jqIdentity}}, true
	}
	var ops []jqOp
	for _, part := range strings.Split(expr, "|") {
		seg, ok := parseJQSegment(strings.TrimSpace(part))
		if !ok {
			return nil, false
		}
		ops = append(ops, seg...)
	}
	return ops, true
}

// parseJQSegment parses one pipe segment: a leading "." followed by members,
// indexes, slices and iteration, optionally chained (.streams[0].app).
func parseJQSegment(seg string) ([]jqOp, bool) {
	if !strings.HasPrefix(seg, ".") {
		return nil, false
	}
	if seg == "." {
		return []jqOp{{kind: jqIdentity}}, true
	}

	var ops []jqOp
	for i := 1; i < len(seg); {
		switch seg[i] {
		case '.':
			// Chain after a bracket: .streams[0].app. Only legal if an op
			// already parsed.
			if len(ops) == 0 {
				return nil, false
			}
			i++
		case '[':
			end := strings.IndexByte(seg[i:], ']')
			if end < 0 {
				return nil, false
			}
			op, ok := parseJQBracket(seg[i+1 : i+end])
			if !ok {
				return nil, false
			}
			ops = append(ops, op)
			i += end + 1
		default:
			// A member must follow the leading "." or a chaining "."; a bare
			// name after a bracket (.a[]x) is not jq.
			if i != 1 && seg[i-1] != '.' {
				return nil, false
			}
			name, n := readJQMember(seg[i:])
			if n == 0 {
				return nil, false
			}
			ops = append(ops, jqOp{kind: jqMember, member: name})
			i += n
		}
	}
	if len(ops) == 0 {
		return nil, false
	}
	return ops, true
}

// readJQMember reads a member name: letters, digits, "_" and "-".
func readJQMember(s string) (string, int) {
	n := 0
	for n < len(s) {
		c := s[n]
		isLetter := c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z'
		isDigit := c >= '0' && c <= '9'
		if !isLetter && !isDigit && c != '_' && c != '-' {
			break
		}
		n++
	}
	return s[:n], n
}

// parseJQBracket parses the inside of "[...]": empty for iterate, N for index,
// N:M for a slice with optional ends.
func parseJQBracket(inner string) (jqOp, bool) {
	if inner == "" {
		return jqOp{kind: jqIterate}, true
	}
	if !strings.Contains(inner, ":") {
		n, err := strconv.Atoi(inner)
		if err != nil {
			return jqOp{}, false
		}
		return jqOp{kind: jqIndex, index: n}, true
	}

	from, to, found := strings.Cut(inner, ":")
	if found && strings.Contains(to, ":") {
		return jqOp{}, false
	}
	op := jqOp{kind: jqSlice}
	if from != "" {
		n, err := strconv.Atoi(from)
		if err != nil {
			return jqOp{}, false
		}
		op.from, op.hasFrom = n, true
	}
	if to != "" {
		n, err := strconv.Atoi(to)
		if err != nil {
			return jqOp{}, false
		}
		op.to, op.hasTo = n, true
	}
	return op, true
}

// evalJQOps walks the parsed operations over decoded JSON. Values that do not
// match the operation yield nil, as jq yields null.
func evalJQOps(ops []jqOp, root any) []any {
	values := []any{root}
	for _, op := range ops {
		switch op.kind {
		case jqIdentity:
			// Leaves values untouched.
		case jqMember:
			next := make([]any, 0, len(values))
			for _, v := range values {
				next = append(next, lookupMember(v, op.member))
			}
			values = next
		case jqIndex:
			next := make([]any, 0, len(values))
			for _, v := range values {
				next = append(next, indexValue(v, op.index))
			}
			values = next
		case jqSlice:
			next := make([]any, 0, len(values))
			for _, v := range values {
				next = append(next, sliceValue(v, op))
			}
			values = next
		case jqIterate:
			var next []any
			for _, v := range values {
				next = append(next, iterateValue(v)...)
			}
			values = next
		}
	}
	return values
}

func lookupMember(v any, name string) any {
	if m, ok := v.(map[string]any); ok {
		return m[name]
	}
	return nil
}

func indexValue(v any, i int) any {
	switch t := v.(type) {
	case []any:
		if i < 0 {
			i += len(t)
		}
		if i < 0 || i >= len(t) {
			return nil
		}
		return t[i]
	case string:
		runes := []rune(t)
		if i < 0 {
			i += len(runes)
		}
		if i < 0 || i >= len(runes) {
			return nil
		}
		return string(runes[i])
	}
	return nil
}

// sliceValue applies .[N:M]. Negative indexes count from the end, and both
// ends may be open; out-of-range ends are clamped.
func sliceValue(v any, op jqOp) any {
	normalize := func(n, length int) int {
		if n < 0 {
			n += length
		}
		if n < 0 {
			return 0
		}
		if n > length {
			return length
		}
		return n
	}

	var length int
	switch t := v.(type) {
	case []any:
		length = len(t)
	case string:
		length = len([]rune(t))
	default:
		return nil
	}

	from, to := 0, length
	if op.hasFrom {
		from = normalize(op.from, length)
	}
	if op.hasTo {
		to = normalize(op.to, length)
	}
	if from > to {
		from = to
	}

	if s, ok := v.(string); ok {
		return string([]rune(s)[from:to])
	}
	return v.([]any)[from:to]
}

// iterateValue returns the elements of an array, or the values of an object in
// key order (jq's .[] behaviour), so a top-level object can be paged too.
func iterateValue(v any) []any {
	switch t := v.(type) {
	case []any:
		return t
	case map[string]any:
		keys := make([]string, 0, len(t))
		for k := range t {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		out := make([]any, 0, len(keys))
		for _, k := range keys {
			out = append(out, t[k])
		}
		return out
	}
	return nil
}

// renderArtifactValues serializes values one per line until the token budget is
// spent, and reports how many were shown.
// artifactShapeHint names the artifact's top level so a too-large read can tell
// the model which expression would narrow it.
func artifactShapeHint(root any) string {
	switch typed := root.(type) {
	case []any:
		unit := "items"
		if len(typed) == 1 {
			unit = "item"
		}
		return fmt.Sprintf("The artifact root is an array of %d %s", len(typed), unit)
	case map[string]any:
		keys := make([]string, 0, len(typed))
		for key := range typed {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		if len(keys) > 8 {
			keys = keys[:8]
		}
		return fmt.Sprintf("The artifact root is an object with keys: %s", strings.Join(keys, ", "))
	default:
		return "The artifact is plain text"
	}
}

func renderArtifactValues(values []any, maxTokens int) (string, int) {
	var b strings.Builder
	used, shown := 0, 0
	for _, v := range values {
		line := marshalCompact(v)
		cost := EstimateTokens(line) + 1
		if used+cost > maxTokens {
			break
		}
		if shown > 0 {
			b.WriteByte('\n')
		}
		b.WriteString(line)
		used += cost
		shown++
	}
	return b.String(), shown
}

func marshalCompact(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		return fmt.Sprintf("%v", v)
	}
	return string(b)
}
