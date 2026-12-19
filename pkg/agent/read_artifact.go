package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/itchyny/gojq"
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
	// readArtifactMaxCountedItems caps how many outputs past the token budget
	// are counted for the notice, so an endless generator stops early.
	readArtifactMaxCountedItems = 50_000

	// Bounds of the artifact outline in a too-large message.
	shapeMaxDepth   = 3
	shapeMaxKeys    = 8
	shapeMaxChars   = 400
	shapeTokensFrom = 500
)

// readArtifactJQTimeout bounds one jq evaluation. gojq checks the context on
// every instruction, so loops and endless generators stop here. A variable so
// tests can shorten it.
var readArtifactJQTimeout = 2 * time.Second

// ReadArtifactArgs is the argument shape of the read_artifact tool. Limit is a
// token budget, not an item count.
type ReadArtifactArgs struct {
	ID    string `json:"id"`
	JQ    string `json:"jq,omitempty"`
	Limit int    `json:"limit,omitempty"`
}

// executeReadArtifact serves the internal read_artifact tool: it runs a jq
// program (gojq) against a stored artifact and returns a bounded part of the
// output. Errors are returned as tool errors so the model can react to them.
func (a *AgentLoop) executeReadArtifact(ctx context.Context, tc ToolCall, req LoopRequest) (content string, isError bool, errorKind string) {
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

	code, err := compileArtifactJQ(args.JQ)
	if err != nil {
		return fmt.Sprintf("invalid jq expression %q: %v", args.JQ, err), true, "tool"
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
		// Not JSON (raw log text): the program runs on the string, so
		// .[N:M], split("\n") and test(...) work on it.
		root = string(art.Raw)
	}

	runCtx, cancel := context.WithTimeout(ctx, readArtifactJQTimeout)
	defer cancel()
	r := renderJQOutput(code.RunWithContext(runCtx, root), maxTokens)

	if r.firstCost > 0 {
		// Not even one item fits. Say how big it is and what the artifact looks
		// like, so the next call is a slice or a deeper path instead of a guess.
		return fmt.Sprintf(
			"read_artifact result too large: the first item is about %d tokens, over the %d-token budget. %s. Use .[] to page an array, a slice (.[0:20]) or a deeper path (.field), filter or aggregate (select, map, group_by, length), or raise limit up to %d.",
			r.firstCost, maxTokens, artifactShapeHint(root), readArtifactMaxTokensCeiling,
		), true, "tool"
	}
	if r.err != nil && r.shown == 0 {
		return "jq error: " + jqErrorText(r.err), true, "tool"
	}

	out := r.out
	switch {
	case r.countCapped:
		out += fmt.Sprintf("\n[NOTICE: %d items shown, the expression produced at least %d. Narrow the expression or set limit.]", r.shown, r.total)
	case r.shown < r.total:
		out += fmt.Sprintf("\n[NOTICE: %d of %d items shown. Narrow the expression or set limit.]", r.shown, r.total)
	}
	if r.err != nil {
		out += fmt.Sprintf("\n[NOTICE: jq stopped with an error after %d items: %s]", r.shown, jqErrorText(r.err))
	}
	if out == "" {
		return "No items matched the expression.", false, ""
	}
	return out, false, ""
}

// compileArtifactJQ parses and compiles a jq program. No environment loader,
// module loader or input iterator is configured: $ENV is empty, and env,
// input, inputs and import fail, so a program sees only the artifact.
func compileArtifactJQ(expr string) (*gojq.Code, error) {
	expr = strings.TrimSpace(expr)
	if expr == "" {
		expr = "."
	}
	query, err := gojq.Parse(expr)
	if err != nil {
		return nil, err
	}
	return gojq.Compile(query)
}

// jqOutput is the bounded rendering of a jq program's output stream.
type jqOutput struct {
	out   string
	shown int
	total int
	// countCapped: counting stopped before the stream ended (item cap or
	// timeout after the budget was spent), so total is a lower bound.
	countCapped bool
	// firstCost is the token cost of the first item when it alone exceeds the
	// budget; zero otherwise.
	firstCost int
	err       error
}

// renderJQOutput serializes outputs one per line until the token budget is
// spent, then only counts the rest.
func renderJQOutput(iter gojq.Iter, maxTokens int) jqOutput {
	var r jqOutput
	var b strings.Builder
	used, full := 0, false
	for {
		v, ok := iter.Next()
		if !ok {
			break
		}
		if err, isErr := v.(error); isErr {
			var halt *gojq.HaltError
			if errors.As(err, &halt) && halt.Value() == nil {
				break
			}
			if full {
				r.countCapped = true
			} else {
				r.err = err
			}
			break
		}
		r.total++
		if full {
			if r.total >= readArtifactMaxCountedItems {
				r.countCapped = true
				break
			}
			continue
		}
		line := marshalCompact(v)
		cost := EstimateTokens(line) + 1
		if used+cost > maxTokens {
			if r.shown == 0 {
				r.firstCost = cost - 1
				break
			}
			full = true
			continue
		}
		if r.shown > 0 {
			b.WriteByte('\n')
		}
		b.WriteString(line)
		used += cost
		r.shown++
	}
	r.out = b.String()
	return r
}

func jqErrorText(err error) string {
	if errors.Is(err, context.DeadlineExceeded) {
		return fmt.Sprintf("evaluation timed out after %s; slice or filter earlier in the program", readArtifactJQTimeout)
	}
	return err.Error()
}

// artifactShapeHint outlines the artifact a few levels deep so a too-large read
// can tell the model which path would narrow it.
func artifactShapeHint(root any) string {
	switch typed := root.(type) {
	case []any:
		unit := "items"
		if len(typed) == 1 {
			unit = "item"
		}
		hint := fmt.Sprintf("The artifact root is an array of %d %s", len(typed), unit)
		if len(typed) > 0 {
			hint += ", each like " + boundedShape(typed[0])
		}
		return hint
	case map[string]any:
		return "The artifact root is an object " + boundedShape(typed)
	default:
		return "The artifact is plain text"
	}
}

// boundedShape lowers the depth until the outline fits shapeMaxChars.
func boundedShape(v any) string {
	var s string
	for depth := shapeMaxDepth; depth >= 0; depth-- {
		s = describeShape(v, depth)
		if len(s) <= shapeMaxChars {
			return s
		}
	}
	return strings.ToValidUTF8(s[:shapeMaxChars], "") + "…"
}

// describeShape renders v as {key: type, ...}; depth is how many more object
// levels are expanded. An array shows its first element at the same depth.
func describeShape(v any, depth int) string {
	switch typed := v.(type) {
	case map[string]any:
		if len(typed) == 0 {
			return "{}"
		}
		if depth <= 0 {
			return fmt.Sprintf("{…%d keys}", len(typed))
		}
		keys := make([]string, 0, len(typed))
		for key := range typed {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		parts := make([]string, 0, shapeMaxKeys+1)
		for i, key := range keys {
			if i == shapeMaxKeys {
				parts = append(parts, fmt.Sprintf("…%d more keys", len(keys)-shapeMaxKeys))
				break
			}
			parts = append(parts, key+": "+describeShape(typed[key], depth-1))
		}
		return "{" + strings.Join(parts, ", ") + "}"
	case []any:
		if len(typed) == 0 {
			return "array of 0"
		}
		return fmt.Sprintf("array of %d %s", len(typed), describeShape(typed[0], depth))
	case string:
		if tokens := EstimateTokens(typed); tokens >= shapeTokensFrom {
			return fmt.Sprintf("string ~%d tokens", tokens)
		}
		return "string"
	case bool:
		return "bool"
	case nil:
		return "null"
	default:
		return "number"
	}
}

// marshalCompact encodes a jq output like jq -c: NaN becomes null and HTML
// characters are not escaped.
func marshalCompact(v any) string {
	b, err := gojq.Marshal(v)
	if err != nil {
		return fmt.Sprintf("%v", v)
	}
	return string(b)
}
