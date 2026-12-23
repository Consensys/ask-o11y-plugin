package plugin

import (
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"text/template"
	"unicode/utf8"

	"github.com/Masterminds/sprig/v3"
	"github.com/grafana/grafana-plugin-sdk-go/backend/resource/httpadapter"
)

// LLMRequestField is an admin-defined body field added to every LLM request.
// Template is a Go text/template rendered against llmIdentity.
type LLMRequestField struct {
	Name     string `json:"name"`
	Template string `json:"template"`
}

// llmRequestFieldsSaltKey is the secureJsonData key exposed to templates as .Salt.
const llmRequestFieldsSaltKey = "llmRequestFieldsSalt"

// llmIdentity is the data available to llmRequestFields templates.
type llmIdentity struct {
	UserLogin string
	UserEmail string
	UserName  string
	UserRole  string
	UserID    int64
	OrgID     string
	// OrgName is claimed by the browser (bootData); empty for runs without a browser request.
	OrgName   string
	RunID     string
	SessionID string
	Workflow  string
	Salt      string
}

/*
LLM request field limits. Sync with src/components/AppConfig/sections/constants.ts
*/

const (
	// maxLLMRequestFields is the maximum number of LLM request fields allowed.
	maxLLMRequestFields = 8
	// maxLLMFieldValueLen is the maximum length of an LLM request field value.
	maxLLMFieldValueLen = 256
)

var (
	llmFieldNameRe = regexp.MustCompile(`^[a-z_][a-z0-9_]{0,63}(\.[A-Za-z0-9_-]{1,64})?$`)
	// reservedLLMFields blocks the use of certain top-level field names of LLM API requests.
	reservedLLMFields = map[string]bool{
		"model": true, "messages": true, "tools": true, "stream": true,
		"stream_options": true, "max_completion_tokens": true, "reasoning_effort": true,
	}
	// removedSprigFuncs lists CPU-heavy or secret-handling Sprig functions that a per-request template does not need.
	removedSprigFuncs = []string{
		"genPrivateKey", "genCA", "genCAWithKey", "genSelfSignedCert",
		"genSelfSignedCertWithKey", "genSignedCert", "genSignedCertWithKey", "buildCustomCert",
		"derivePassword", "bcrypt", "htpasswd", "encryptAES", "decryptAES",
	}
	// errLLMRequestFieldsInvalid is returned when the LLM request fields configuration is invalid.
	errLLMRequestFieldsInvalid = errors.New("llmRequestFields configuration is invalid")
)

// compiledLLMField represents a single compiled LLM request field.
// Compiled only once during configuration and reused for rendering.
type compiledLLMField struct {
	name, top, sub string
	tmpl           *template.Template
}

// llmRequestFields holds the compiled configuration. A nil value means the
// feature is off; a non-nil err means the configuration is invalid and every
// render fails until an admin fixes it.
type llmRequestFields struct {
	fields []compiledLLMField
	salt   string
	err    error
}

// llmTemplateFuncs returns the template functions
// excluded from per-request templates for security and performance reasons.
func llmTemplateFuncs() template.FuncMap {
	// Hermetic: no env, expandenv, getHostByName, time or random functions.
	funcs := sprig.HermeticTxtFuncMap()
	for _, name := range removedSprigFuncs {
		delete(funcs, name)
	}
	return funcs
}

// newLLMRequestFields compiles the configuration. It returns nil when no
// field is configured, so the request body stays unchanged.
func newLLMRequestFields(fields []LLMRequestField, salt string) *llmRequestFields {
	if len(fields) == 0 {
		return nil
	}
	r, err := compileLLMRequestFields(fields, salt)
	if err != nil {
		return &llmRequestFields{err: err}
	}
	return r
}

// compileLLMRequestFields compiles the LLM request fields configuration, with validation and template parsing.
func compileLLMRequestFields(fields []LLMRequestField, salt string) (*llmRequestFields, error) {
	if len(fields) > maxLLMRequestFields {
		return nil, fmt.Errorf("llmRequestFields: at most %d fields allowed", maxLLMRequestFields)
	}
	funcs := llmTemplateFuncs()
	r := &llmRequestFields{salt: salt}
	kinds := map[string]string{}
	seen := map[string]bool{}
	for _, f := range fields {
		if !llmFieldNameRe.MatchString(f.Name) {
			return nil, fmt.Errorf("llmRequestFields: invalid field name %q", f.Name)
		}
		top, sub, _ := strings.Cut(f.Name, ".")
		if reservedLLMFields[top] {
			return nil, fmt.Errorf("llmRequestFields: field %q is reserved", top)
		}
		if seen[f.Name] {
			return nil, fmt.Errorf("llmRequestFields: duplicate field %q", f.Name)
		}
		kind := "value"
		if sub != "" {
			kind = "object"
		}
		if k, ok := kinds[top]; ok && k != kind {
			return nil, fmt.Errorf("llmRequestFields: %q used both as value and object", top)
		}
		kinds[top], seen[f.Name] = kind, true

		t, err := template.New(f.Name).Funcs(funcs).Parse(f.Template)
		if err != nil {
			return nil, fmt.Errorf("llmRequestFields: field %q: %w", f.Name, err)
		}
		r.fields = append(r.fields, compiledLLMField{name: f.Name, top: top, sub: sub, tmpl: t})
	}
	// A dry run with placeholder values catches unknown variables at load time.
	if _, err := r.render(llmIdentity{
		UserLogin: "login", UserEmail: "user@example.com", UserName: "name", UserRole: "Viewer",
		UserID: 1, OrgID: "1", OrgName: "org", RunID: "run", SessionID: "session", Workflow: "workflow",
	}); err != nil {
		return nil, err
	}
	return r, nil
}

// Err reports an invalid configuration. Safe on a nil receiver.
func (r *llmRequestFields) Err() error {
	if r == nil || r.err == nil {
		return nil
	}
	return fmt.Errorf("%w: %w", errLLMRequestFieldsInvalid, r.err)
}

// Render builds the extra body fields for one run. It returns nil when the
// feature is off or every value renders empty.
func (r *llmRequestFields) Render(id llmIdentity) (map[string]any, error) {
	if r == nil {
		return nil, nil
	}
	if err := r.Err(); err != nil {
		return nil, err
	}
	return r.render(id)
}

// render executes the compiled templates for the given identity and
// returns the extra body fields.
func (r *llmRequestFields) render(id llmIdentity) (map[string]any, error) {
	id.Salt = r.salt
	out := map[string]any{}
	for _, f := range r.fields {
		var b strings.Builder
		if err := f.tmpl.Execute(&b, id); err != nil {
			return nil, fmt.Errorf("llmRequestFields: field %q: %w", f.name, err)
		}
		v := truncateUTF8(b.String(), maxLLMFieldValueLen)
		if v == "" {
			continue
		}
		if f.sub == "" {
			out[f.top] = v
			continue
		}
		obj, _ := out[f.top].(map[string]string)
		if obj == nil {
			obj = map[string]string{}
			out[f.top] = obj
		}
		obj[f.sub] = v
	}
	if len(out) == 0 {
		return nil, nil
	}
	return out, nil
}

// llmIdentityFromRequest fills the caller identity from the Grafana plugin
// context; OrgID comes from the context too, never from the request body.
func llmIdentityFromRequest(r *http.Request) llmIdentity {
	id := llmIdentity{
		UserLogin: getUserLogin(r),
		UserRole:  getUserRole(r),
		UserID:    getUserID(r),
		OrgID:     strconv.FormatInt(getOrgID(r), 10),
	}
	if u := httpadapter.PluginConfigFromContext(r.Context()).User; u != nil {
		id.UserEmail = u.Email
		id.UserName = u.Name
	}
	return id
}

// truncateUTF8 truncates the string to the given byte length, ensuring it ends on a valid UTF-8 rune boundary.
func truncateUTF8(s string, n int) string {
	if len(s) <= n {
		return s
	}
	for n > 0 && !utf8.RuneStart(s[n]) {
		n--
	}
	return s[:n]
}
