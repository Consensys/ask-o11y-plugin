package agent

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

// Artifact storage bounds. A run gets a fixed byte budget, purged oldest-first;
// a single artifact may not exceed maxArtifactBytes so one pathological result
// cannot evict everything else in the run.
const (
	defaultArtifactStoreBytes = 64 << 20
	maxArtifactBytes          = 16 << 20
)

// DefaultArtifactThresholdTokens is the size at which a tool result stops
// being context and becomes an artifact: at or above it the model sees a
// bounded preview plus the artifact id, below it the result is unchanged.
const DefaultArtifactThresholdTokens = 4000

// DefaultArtifactPreviewTokens bounds the preview the model sees in place of
// a stored artifact, so the size of a preview does not depend on the size of
// the result that produced it.
const DefaultArtifactPreviewTokens = 2000

// Artifact is one stored tool result. Raw is never mutated after Put, so a
// reader may hold it after releasing the store lock.
type Artifact struct {
	ID      string // "a1", per run
	Tool    string
	Raw     []byte
	Bytes   int
	Rows    int // best-effort, 0 when not counted
	Created time.Time
}

// ArtifactStore is the run-scoped evidence store. IDs are stable for the life
// of the run; a purged ID answers "not found" from that point on.
type ArtifactStore struct {
	mu       sync.Mutex
	next     int
	byID     map[string]*Artifact
	order    []string
	total    int64
	maxBytes int64
}

var (
	errArtifactTooLarge = errors.New("artifact exceeds the per-artifact size limit")
	errArtifactStoreNil = errors.New("artifact store unavailable")
)

// NewArtifactStore creates an empty store bounded at maxBytes. A non-positive
// budget falls back to defaultArtifactStoreBytes.
func NewArtifactStore(maxBytes int64) *ArtifactStore {
	if maxBytes <= 0 {
		maxBytes = defaultArtifactStoreBytes
	}
	return &ArtifactStore{
		byID:     make(map[string]*Artifact),
		maxBytes: maxBytes,
	}
}

// Put stores one tool result and returns its artifact. When the store is over
// budget the oldest artifacts are purged first (FIFO by insertion order). A
// result larger than maxArtifactBytes is rejected; the caller keeps the
// preview and tells the model the full result was not stored.
func (s *ArtifactStore) Put(tool string, raw []byte, rows int) (*Artifact, error) {
	if s == nil {
		return nil, errArtifactStoreNil
	}
	if int64(len(raw)) > maxArtifactBytes {
		return nil, fmt.Errorf("%w (%d bytes, max %d bytes)", errArtifactTooLarge, len(raw), maxArtifactBytes)
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	for s.total+int64(len(raw)) > s.maxBytes && len(s.order) > 0 {
		s.purgeOldestLocked()
	}
	if s.total+int64(len(raw)) > s.maxBytes {
		return nil, fmt.Errorf("artifact store is full (%d of %d bytes in use)", s.total, s.maxBytes)
	}

	// IDs are never reused: next is monotonic even across Purge, so an id the
	// model saw earlier can never resolve to a different artifact later.
	s.next++
	art := &Artifact{
		ID:      "a" + strconv.Itoa(s.next),
		Tool:    tool,
		Raw:     raw,
		Bytes:   len(raw),
		Rows:    rows,
		Created: time.Now().UTC(),
	}
	s.byID[art.ID] = art
	s.order = append(s.order, art.ID)
	s.total += int64(len(raw))
	return art, nil
}

// Get returns the artifact with that id. The returned copy is safe to read
// after the lock is released even if the original is purged concurrently.
func (s *ArtifactStore) Get(id string) (*Artifact, bool) {
	if s == nil {
		return nil, false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	art, ok := s.byID[id]
	if !ok {
		return nil, false
	}
	cp := *art
	return &cp, true
}

// Purge drops every artifact and resets the byte budget. The id counter is
// deliberately not reset (see Put).
func (s *ArtifactStore) Purge() {
	if s == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.byID = make(map[string]*Artifact)
	s.order = nil
	s.total = 0
}

func (s *ArtifactStore) purgeOldestLocked() {
	if len(s.order) == 0 {
		return
	}
	oldest := s.order[0]
	s.order = s.order[1:]
	if art, ok := s.byID[oldest]; ok {
		s.total -= int64(art.Bytes)
		delete(s.byID, oldest)
	}
}

// ingestToolResult is the arrival gate for every tool result except
// read_artifact's own output: at or above DefaultArtifactThresholdTokens the
// content is stored as an artifact and replaced by a bounded preview that names
// the id and the row count; below it the content is returned unchanged. Error
// results are never stored — they are short, deterministic diagnostics whose
// wording must survive verbatim.
//
// read_artifact is excluded because its output is already bounded by the tool's
// own cap. Re-ingesting a paged read would store the slice the model just asked
// for and hand back a smaller preview, so paging would never deliver a full
// slice.
//
// The returned text does not include the "[evidence id: eN]" header; the caller
// prepends it so the header stays the first line.
func (a *AgentLoop) ingestToolResult(content, toolName string, store *ArtifactStore, isError bool) (string, bool) {
	if isError || toolName == readArtifactToolName || EstimateTokens(content) < DefaultArtifactThresholdTokens {
		return content, false
	}

	preview, rows, shown, scope := previewArtifact(content, DefaultArtifactPreviewTokens)
	art, err := store.Put(toolName, []byte(content), rows)
	if err != nil {
		// Put failed (store missing or the result is larger than one artifact
		// may be): fall back to the bounded preview alone and say so. Never
		// drop a result silently.
		a.logger.Debug("Tool result exceeded the artifact store", "tool", toolName, "bytes", len(content), "error", err)
		return preview + fmt.Sprintf(ingestionTruncationNotice, len(preview), len(content)), false
	}

	rangeLabel := fmt.Sprintf("first %d of %d rows", shown, rows)
	if scope != "" {
		rangeLabel = fmt.Sprintf("first %d of %d rows from %s", shown, rows, scope)
	}
	return fmt.Sprintf("[artifact: %s] tool=%s bytes=%d rows=%d\n[preview: %s]\n%s\n[NOTICE: preview only. %s holds %d rows. Call read_artifact with a jq expression to read the rows you need. Do not re-run the query to see the rest.]",
		art.ID, art.Tool, art.Bytes, art.Rows, rangeLabel, preview, art.ID, art.Rows), true
}

// previewArtifact renders a bounded preview of a tool result and its
// best-effort row count. A JSON array is previewed by elements (the preview is
// a valid JSON array). A JSON object is previewed through its largest top-level
// array, because tool results arrive inside compact envelopes; scope names that
// field so the model can address it with read_artifact. Anything else is
// previewed by lines, and the line count is the row count.
func previewArtifact(content string, maxTokens int) (preview string, rows, shown int, scope string) {
	if maxTokens <= 0 {
		maxTokens = DefaultArtifactPreviewTokens
	}
	raw := []byte(content)

	var arr []json.RawMessage
	if err := json.Unmarshal(raw, &arr); err == nil {
		preview, rows, shown = previewJSONArray(arr, maxTokens)
		return preview, rows, shown, ""
	}
	if field, envelope, ok := largestArrayField(raw); ok {
		preview, rows, shown = previewJSONArray(envelope, maxTokens)
		return preview, rows, shown, "." + field
	}

	lines := strings.Split(content, "\n")
	if content == "" {
		return "", 0, 0, ""
	}

	var b strings.Builder
	used := 0
	for _, line := range lines {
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
	if shown == 0 {
		return bytePreview(content, maxTokens), len(lines), 1, ""
	}
	return b.String(), len(lines), shown, ""
}

// largestArrayField finds the largest top-level JSON array in an object. Grafana
// tool results arrive inside compact envelopes ("results", "data", "frames",
// …); previewing such an envelope as one line would report a single row for
// thousands. Keys are visited in sorted order, so the choice is stable.
func largestArrayField(raw []byte) (string, []json.RawMessage, bool) {
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(raw, &obj); err != nil {
		return "", nil, false
	}
	keys := make([]string, 0, len(obj))
	for key := range obj {
		keys = append(keys, key)
	}
	sort.Strings(keys)

	best := ""
	var bestArray []json.RawMessage
	for _, key := range keys {
		var candidate []json.RawMessage
		if err := json.Unmarshal(obj[key], &candidate); err != nil || len(candidate) == 0 {
			continue
		}
		if len(candidate) > len(bestArray) {
			best, bestArray = key, candidate
		}
	}
	if best == "" {
		return "", nil, false
	}
	return best, bestArray, true
}

// previewJSONArray previews the first elements of a JSON array that fit in
// maxTokens, keeping the preview itself valid JSON.
func previewJSONArray(arr []json.RawMessage, maxTokens int) (preview string, rows, shown int) {
	if len(arr) == 0 {
		return "[]", 0, 0
	}

	// Estimate per element rather than re-measuring the whole builder on each
	// append: a 16 MiB result would otherwise cost quadratic time. The estimate
	// is conservative (whole-content ratios can only be lower), so the preview
	// stays under the budget.
	var b strings.Builder
	b.WriteByte('[')
	used := 1
	for _, el := range arr {
		var compact bytes.Buffer
		if err := json.Compact(&compact, el); err != nil {
			compact.Reset()
			compact.Write(el)
		}
		item := compact.String()
		cost := EstimateTokens(item) + 2 // separator, or the closing bracket
		if used+cost > maxTokens {
			break
		}
		if shown > 0 {
			b.WriteByte(',')
		}
		b.WriteString(item)
		used += cost
		shown++
	}
	if shown == 0 {
		// A single element is larger than the whole preview budget: show a
		// byte-bounded fragment of it instead of nothing.
		var compact bytes.Buffer
		if err := json.Compact(&compact, arr[0]); err != nil {
			compact.Reset()
			compact.Write(arr[0])
		}
		return bytePreview(compact.String(), maxTokens), len(arr), 1
	}
	b.WriteByte(']')
	return b.String(), len(arr), shown
}

// bytePreview cuts content to roughly maxTokens using a chars-per-token ratio
// well below both EstimateTokens ratios, so the result stays under the budget
// whatever the content looks like, and never splits a UTF-8 rune.
func bytePreview(content string, maxTokens int) string {
	maxChars := int(float64(maxTokens) * 2)
	if maxChars < len(content) {
		cut := maxChars
		for cut > 0 && !utf8.RuneStart(content[cut]) {
			cut--
		}
		content = content[:cut] + "…"
	}
	return content
}
