package agent

import (
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
	"testing"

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
	content, isError, _ = loop.executeReadArtifact(toolCall("tc_read", readArtifactToolName, args), LoopRequest{artifacts: store})
	return content, isError
}

func TestReadArtifactSubset(t *testing.T) {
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

	// Unsupported forms must be rejected with the exact error string.
	for _, expr := range []string{
		`select(.a)`,
		`.a + 1`,
		`map(.a)`,
		`keys`,
		`.["a"]`,
		`..`,
		`.a[]x`,
		`.a |`,
		`| .a`,
		`length`,
	} {
		store := readArtifactFixture(t, doc)
		got, isError := callReadArtifact(t, store, fmt.Sprintf(`{"id":"a1","jq":%q}`, expr))
		if !isError {
			t.Errorf("expression %q should be rejected, got %q", expr, got)
			continue
		}
		want := fmt.Sprintf("unsupported jq expression %q: only .field, .[N], .[N:M], .[] and | are supported", expr)
		if got != want {
			t.Errorf("expression %q: got %q, want %q", expr, got, want)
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
		"Use .[] to page an array, a slice (.[0:20]) or a deeper path (.field)",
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
	payload := `{"data":{"result":[` + strings.Repeat(`{"x":"`+strings.Repeat("y", 30_000)+`"},`, 3) + `{}]},"status":"success"}`
	store := readArtifactFixture(t, payload)

	got, isError := callReadArtifact(t, store, `{"id":"a1","jq":"."}`)
	if !isError {
		t.Fatalf("oversized object read must be an error, got %q", tail(got, 120))
	}
	if !strings.Contains(got, "The artifact root is an object with keys: data, status") {
		t.Errorf("got %q, want the object keys in the message", tail(got, 200))
	}
}
