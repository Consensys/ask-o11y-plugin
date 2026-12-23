package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/grafana/grafana-plugin-sdk-go/backend/log"
)

// readArtifactFixture stores one payload and returns the store it lives in.
func readArtifactFixture(t *testing.T, payload string) *ArtifactStore {
	t.Helper()
	store := NewArtifactStore(defaultArtifactStoreBytes)
	if _, err := store.Put("fixture", []byte(payload), 0); err != nil {
		t.Fatalf("Put: %v", err)
	}
	return store
}

func callReadArtifact(t *testing.T, store *ArtifactStore, args string) (content string, isError bool) {
	t.Helper()
	loop := NewAgentLoop(nil, nil, log.DefaultLogger)
	content, isError, _ = loop.executeReadArtifact(context.Background(), toolCall("tc_read", readArtifactToolName, args), LoopRequest{artifacts: store})
	return content, isError
}

func TestReadArtifactPaths(t *testing.T) {
	doc := `{"total":2,"ok":true,"streams":[{"stream":{"app":"checkout"},"values":[["1","a"]]},{"stream":{"app":"api"},"values":[]}]}`
	arr := `[{"a":1},{"b":2},{"c":3},{"d":4},{"e":5}]`
	nested := `{"a":{"b":{"c":"deep"}}}`

	cases := []struct {
		name    string
		payload string
		jq      string
		want    string
	}{
		{name: "identity", payload: doc, jq: ".", want: canonicalJSON(t, doc)},
		{name: "member", payload: doc, jq: ".total", want: "2"},
		{name: "bool member", payload: doc, jq: ".ok", want: "true"},
		{name: "chained member", payload: nested, jq: ".a.b.c", want: `"deep"`},
		{name: "index", payload: arr, jq: ".[0]", want: `{"a":1}`},
		{name: "negative index", payload: arr, jq: ".[-1]", want: `{"e":5}`},
		{name: "slice", payload: arr, jq: ".[1:3]", want: `[{"b":2},{"c":3}]`},
		{name: "open end", payload: arr, jq: ".[2:]", want: `[{"c":3},{"d":4},{"e":5}]`},
		{name: "open start", payload: arr, jq: ".[:2]", want: `[{"a":1},{"b":2}]`},
		{name: "negative slice", payload: arr, jq: ".[-2:]", want: `[{"d":4},{"e":5}]`},
		{name: "iterate", payload: arr, jq: ".[]", want: "{\"a\":1}\n{\"b\":2}\n{\"c\":3}\n{\"d\":4}\n{\"e\":5}"},
		{name: "pipe", payload: doc, jq: ".streams | .[] | .stream.app", want: "\"checkout\"\n\"api\""},
		{name: "empty expression is identity", payload: nested, jq: "", want: nested},
		{name: "member then index", payload: doc, jq: ".streams[0].stream.app", want: `"checkout"`},
		// A text artifact is a string: slice it to page through raw log text.
		{name: "text slice", payload: "abcdefghij", jq: ".[2:5]", want: `"cde"`},
		// A missing member yields null, as jq does.
		{name: "missing member", payload: doc, jq: ".nope", want: "null"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			store := readArtifactFixture(t, tc.payload)
			got, isError := callReadArtifact(t, store, fmt.Sprintf(`{"id":"a1","jq":%q}`, tc.jq))
			if isError {
				t.Fatalf("unexpected tool error: %q", got)
			}
			if got != tc.want {
				t.Errorf("jq %q: got %q, want %q", tc.jq, got, tc.want)
			}
		})
	}

	// Syntax and compile errors name the expression.
	for _, expr := range []string{`.a |`, `| .a`, `.a[]x`, `nosuchfunc`} {
		store := readArtifactFixture(t, doc)
		got, isError := callReadArtifact(t, store, fmt.Sprintf(`{"id":"a1","jq":%q}`, expr))
		if !isError || !strings.HasPrefix(got, fmt.Sprintf("invalid jq expression %q: ", expr)) {
			t.Errorf("expression %q: got %q (isError=%v)", expr, got, isError)
		}
	}

	// Unknown id: the exact not-found message.
	store := readArtifactFixture(t, doc)
	got, isError := callReadArtifact(t, store, `{"id":"a7","jq":"."}`)
	if !isError {
		t.Fatalf("unknown artifact id must be an error, got %q", got)
	}
	want := `artifact "a7" not found. It may have been purged when the run exceeded its artifact budget; re-run the tool if you need the data.`
	if got != want {
		t.Errorf("got %q, want %q", got, want)
	}

	// A purged id answers not found from that point on.
	store.Purge()
	if got, isError := callReadArtifact(t, store, `{"id":"a1","jq":"."}`); !isError || !strings.HasPrefix(got, `artifact "a1" not found.`) {
		t.Errorf("purged artifact: got %q (isError=%v)", got, isError)
	}
}

func TestReadArtifactTooLarge(t *testing.T) {
	// 5000 small items: .[] yields them one at a time, so the reply is the
	// first batch that fits plus the item-count notice.
	var b strings.Builder
	b.WriteByte('[')
	for i := 0; i < 5000; i++ {
		if i > 0 {
			b.WriteByte(',')
		}
		fmt.Fprintf(&b, `{"i":%d}`, i)
	}
	b.WriteByte(']')
	store := readArtifactFixture(t, b.String())

	got, isError := callReadArtifact(t, store, `{"id":"a1","jq":".[]"}`)
	if isError {
		t.Fatalf("unexpected tool error: %q", got)
	}
	if !strings.Contains(got, "of 5000 items shown. Narrow the expression or set limit.]") {
		t.Fatalf("missing the item-count notice: %q", tail(got, 120))
	}
	body, notice, _ := strings.Cut(got, "\n[NOTICE: ")
	shown := countLines(body)
	if shown == 0 || shown >= 5000 {
		t.Errorf("expected a partial result, got %d of 5000 items", shown)
	}
	if !strings.HasPrefix(notice, strconv.Itoa(shown)+" of 5000 items") {
		t.Errorf("notice count disagrees with the body: %q vs %d items", notice, shown)
	}
	if tokens := EstimateTokens(body); tokens > DefaultReadArtifactMaxTokens {
		t.Errorf("body is %d tokens, want at most %d", tokens, DefaultReadArtifactMaxTokens)
	}

	// One item that cannot fit even at the ceiling: the third error string.
	single := `["` + strings.Repeat("x", 60_000) + `"]`
	store = readArtifactFixture(t, single)
	got, isError = callReadArtifact(t, store, `{"id":"a1","jq":".[]"}`)
	if !isError {
		t.Fatalf("an oversized single item must be an error, got %q", tail(got, 120))
	}
	for _, part := range []string{
		"read_artifact result too large: the first item is about",
		"over the 4000-token budget",
		"The artifact root is an array of 1 item",
		"Use .[] to page an array, a slice (.[0:20]) or a deeper path (.field), filter or aggregate",
		"raise limit up to 8000",
	} {
		if !strings.Contains(got, part) {
			t.Errorf("got %q, missing %q", tail(got, 200), part)
		}
	}
}

// canonicalJSON renders payload the way the tool does: decoded and re-encoded
// compactly, with object keys sorted.
func canonicalJSON(t *testing.T, payload string) string {
	t.Helper()
	var v any
	if err := json.Unmarshal([]byte(payload), &v); err != nil {
		t.Fatalf("fixture is not JSON: %v", err)
	}
	return marshalCompact(v)
}

func countLines(s string) int {
	if s == "" {
		return 0
	}
	return strings.Count(s, "\n") + 1
}

func tail(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return "..." + s[len(s)-n:]
}

func TestReadArtifact_TooLargeNamesTheObjectKeys(t *testing.T) {
	payload := `{"data":{"result":[` + strings.Repeat(`{"x":"`+strings.Repeat("y", 60_000)+`"},`, 3) + `{}]},"status":"success"}`
	store := readArtifactFixture(t, payload)

	got, isError := callReadArtifact(t, store, `{"id":"a1","jq":"."}`)
	if !isError {
		t.Fatalf("oversized object read must be an error, got %q", tail(got, 120))
	}
	if !strings.Contains(got, "The artifact root is an object {data: {result: array of 4 {x: string ~15000 tokens}}, status: string}") {
		t.Errorf("got %q, want the object outline in the message", tail(got, 400))
	}
}

func TestReadArtifact_TooLargeOutlinesNestedFields(t *testing.T) {
	page := map[string]any{"metadata": map[string]any{
		"id":    "4815162342",
		"title": "Observability Runbooks",
		"space": map[string]any{"key": "INFRA", "name": "INFRA"},
		"content": map[string]any{
			"format": "markdown",
			"value":  strings.Repeat("# Runbook\nsome prose text here\n", 4000),
		},
	}}
	raw, err := json.Marshal(page)
	if err != nil {
		t.Fatal(err)
	}
	store := readArtifactFixture(t, string(raw))

	got, isError := callReadArtifact(t, store, `{"id":"a1","jq":"."}`)
	if !isError {
		t.Fatalf("oversized page read must be an error, got %q", tail(got, 120))
	}
	want := "The artifact root is an object {metadata: {content: {format: string, value: string ~"
	if !strings.Contains(got, want) || !strings.Contains(got, "id: string, space: {key: string, name: string}, title: string}}.") {
		t.Errorf("got %q, want the nested outline", got)
	}
}

func TestArtifactShapeHintBounds(t *testing.T) {
	wide := map[string]any{}
	for i := 0; i < 20; i++ {
		wide[fmt.Sprintf("k%02d", i)] = map[string]any{"a": map[string]any{"b": map[string]any{"c": 1}}}
	}
	hint := artifactShapeHint(wide)
	if !strings.Contains(hint, "…12 more keys") {
		t.Errorf("key cap missing: %q", hint)
	}
	if !strings.Contains(hint, "{…1 keys}") {
		t.Errorf("depth cap missing: %q", hint)
	}

	long := map[string]any{}
	for i := 0; i < 8; i++ {
		long[strings.Repeat("k", 60)+strconv.Itoa(i)] = map[string]any{strings.Repeat("n", 60): 1}
	}
	if hint := artifactShapeHint(long); len(hint) > shapeMaxChars+40 {
		t.Errorf("hint is %d chars: %q", len(hint), hint)
	}
}

func TestReadArtifactFullJQ(t *testing.T) {
	logs := `[{"pod":"a","level":"error","value":3},{"pod":"b","level":"info","value":9},{"pod":"a","level":"error","value":1},{"pod":"c","level":"warn","value":5}]`
	page := `{"content":{"value":"# Intro\ntext\n## Steps\nrun <x> & y\n## Next\nend"}}`

	cases := []struct {
		name    string
		payload string
		jq      string
		want    string
	}{
		{name: "select", payload: logs, jq: `.[] | select(.level == "error") | .value`, want: "3\n1"},
		{name: "group_by", payload: logs, jq: `group_by(.pod) | map({pod: .[0].pod, n: length})`, want: `[{"n":2,"pod":"a"},{"n":1,"pod":"b"},{"n":1,"pod":"c"}]`},
		{name: "sort_by top", payload: logs, jq: `sort_by(-.value) | .[:2] | map(.pod)`, want: `["b","c"]`},
		{name: "average", payload: logs, jq: `map(.value) | add / length`, want: "4.5"},
		{name: "keys", payload: logs, jq: `.[0] | keys`, want: `["level","pod","value"]`},
		// The Confluence section-slice pattern: lines of a Markdown page.
		{name: "line slice", payload: page, jq: `.content.value | split("\n") | .[2:4] | join("\n")`, want: `"## Steps\nrun <x> & y"`},
		{name: "text regex", payload: "ok\nERROR disk\nok", jq: `split("\n") | map(select(test("^ERROR")))`, want: `["ERROR disk"]`},
		{name: "empty output", payload: logs, jq: `.[] | select(.level == "fatal")`, want: "No items matched the expression."},
		{name: "env is empty", payload: logs, jq: `$ENV | length`, want: "0"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, isError := callReadArtifact(t, readArtifactFixture(t, tc.payload), fmt.Sprintf(`{"id":"a1","jq":%q}`, tc.jq))
			if isError {
				t.Fatalf("unexpected tool error: %q", got)
			}
			if got != tc.want {
				t.Errorf("jq %q: got %q, want %q", tc.jq, got, tc.want)
			}
		})
	}

	// A runtime error before any output is a tool error.
	got, isError := callReadArtifact(t, readArtifactFixture(t, logs), `{"id":"a1","jq":"error(\"boom\")"}`)
	if !isError || got != "jq error: error: boom" {
		t.Errorf("runtime error: got %q (isError=%v)", got, isError)
	}

	// After some output, the error becomes a notice and the output is kept.
	got, isError = callReadArtifact(t, readArtifactFixture(t, logs), `{"id":"a1","jq":".[0].pod, error(\"boom\")"}`)
	if isError || got != "\"a\"\n[NOTICE: jq stopped with an error after 1 items: error: boom]" {
		t.Errorf("partial error: got %q (isError=%v)", got, isError)
	}

	// input has no input iterator, so the program cannot read past the artifact.
	if got, isError := callReadArtifact(t, readArtifactFixture(t, logs), `{"id":"a1","jq":"input"}`); !isError {
		t.Errorf("input must fail, got %q", got)
	}

	// halt ends the stream without an error.
	if got, isError := callReadArtifact(t, readArtifactFixture(t, logs), `{"id":"a1","jq":"1, halt, 2"}`); isError || got != "1" {
		t.Errorf("halt: got %q (isError=%v)", got, isError)
	}
}

func TestReadArtifactJQBounds(t *testing.T) {
	prev := readArtifactJQTimeout
	readArtifactJQTimeout = 50 * time.Millisecond
	t.Cleanup(func() { readArtifactJQTimeout = prev })

	store := readArtifactFixture(t, `[1]`)
	got, isError := callReadArtifact(t, store, `{"id":"a1","jq":"def f: f; f"}`)
	if !isError || !strings.HasPrefix(got, "jq error: evaluation timed out after 50ms") {
		t.Errorf("endless program: got %q (isError=%v)", got, isError)
	}

	// An endless generator past the budget stops at the count cap or the
	// timeout, and the notice gives a lower bound.
	got, isError = callReadArtifact(t, store, `{"id":"a1","jq":"range(infinite)","limit":100}`)
	if isError {
		t.Fatalf("unexpected tool error: %q", got)
	}
	if !strings.Contains(got, "items shown, the expression produced at least") {
		t.Errorf("missing the lower-bound notice: %q", tail(got, 160))
	}
}
