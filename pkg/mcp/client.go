package mcp

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/grafana/grafana-plugin-sdk-go/backend/log"
	"github.com/grafana/grafana-plugin-sdk-go/config"
	mcpsdk "github.com/modelcontextprotocol/go-sdk/mcp"
)

// OperationMetadata stores metadata about an OpenAPI operation
type OperationMetadata struct {
	Path    string
	Method  string
	BaseURL string
}

// Client represents an MCP client for a single server
type Client struct {
	config ServerConfig
	logger log.Logger
	mu     sync.RWMutex
	tools  []Tool
	// toolsStale records that the published catalog is known to disagree with
	// the server (an unknown-tool failure, or a list_changed notification).
	// Readers keep serving tools: the slice is never emptied, because
	// FindToolByName must keep resolving in-flight runs while a refresh runs.
	toolsStale bool
	// catalogGen increments on every successful publication. A caller that
	// waited on refreshMu behind another caller's refresh compares it against
	// the value it saw before its failed call: a moved generation means the
	// catalog is already newer, so the caller retries without a second I/O.
	// Guarded by mu.
	catalogGen uint64
	// toolsDirty is written only by the SDK's tool-list-changed notification
	// callback, which must not take a lock: the SDK dispatches it from the
	// connection reader while connectMCP holds mu. Cleared only by
	// publishTools, after a successful listing.
	toolsDirty atomic.Bool
	// refreshMu serialises catalog refreshes for this server and guards
	// lastRefresh. Lock order: refreshMu, then mu. Never the reverse.
	refreshMu sync.Mutex
	// lastRefresh is the time of the last successful re-list. It bounds
	// failure-triggered refreshes to one per toolCatalogRefreshMinInterval.
	// Guarded by refreshMu.
	lastRefresh time.Time
	// listTools is a test seam. Nil means "use the real transport dispatch".
	// Set once before the client is used.
	listTools         func(context.Context) ([]Tool, error)
	mcpClient         *mcpsdk.Client
	session           *mcpsdk.ClientSession
	operationMetadata map[string]OperationMetadata
	openAPISpec       map[string]interface{}
	ctx               context.Context
	cancel            context.CancelFunc
	httpClient        *http.Client
	// sessionCreatedAt tracks when the current MCP session was established so
	// forceReconnect can dedupe reconnect storms when the on-call retry path
	// has already refreshed the session within the last few seconds.
	sessionCreatedAt time.Time
	// sessionCancel tears down the context backing the current session. The
	// SSE transport binds its long-lived event stream to the ctx passed to
	// Connect, so that ctx must outlive the connect call and only be
	// cancelled when the session is replaced or the client closes.
	sessionCancel context.CancelFunc
	// perUserToken is set for servers with an OAuth block and supplies the
	// per-request bearer token for the current user. Nil for static-header
	// servers, which keeps the old behavior.
	perUserToken PerUserTokenProvider
}

// SetPerUserTokenProvider wires a provider that injects the current user's
// bearer token on outbound requests for OAuth-enabled servers. It takes
// effect on the next (re)connect; sessions reconnect per call when org
// context is present, so in practice it applies immediately.
func (c *Client) SetPerUserTokenProvider(p PerUserTokenProvider) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.perUserToken = p
}

// customRoundTripper wraps http.RoundTripper to add custom headers
type customRoundTripper struct {
	base       http.RoundTripper
	orgID      string
	orgName    string
	scopeOrgId string // Direct X-Scope-OrgId value (takes priority over orgName)
	config     ServerConfig
}

func (t *customRoundTripper) RoundTrip(req *http.Request) (*http.Response, error) {
	// Clone the request to avoid modifying the original
	req = req.Clone(req.Context())

	// Forward org headers to all MCP servers
	// Each server can choose which headers to use based on its requirements

	// X-Grafana-Org-Id: Grafana's numeric organization ID
	if t.orgID != "" {
		req.Header.Set("X-Grafana-Org-Id", t.orgID)
	}

	// X-Scope-OrgID: Tenant identifier for multi-tenant systems (Mimir/Cortex/Loki)
	// Priority: scopeOrgId (direct value) > orgName (Grafana org name as fallback)
	if t.scopeOrgId != "" {
		req.Header.Set("X-Scope-OrgID", t.scopeOrgId)
	} else if t.orgName != "" {
		req.Header.Set("X-Scope-OrgID", t.orgName)
	}

	// Add any configured headers (can override the above if needed).
	// "Host" must be set via req.Host, not req.Header — Go ignores Header["Host"].
	// For OAuth-enabled servers the static Authorization header is never
	// applied: the per-user token round tripper owns that slot.
	skipAuth := t.config.OAuth != nil
	for key, value := range t.config.Headers {
		if strings.EqualFold(key, "Host") {
			req.Host = value
		} else if skipAuth && strings.EqualFold(key, "Authorization") {
			continue
		} else {
			req.Header.Set(key, value)
		}
	}

	return t.base.RoundTrip(req)
}

func NewClient(parent context.Context, config ServerConfig, logger log.Logger, httpClient *http.Client) *Client {
	ctx, cancel := context.WithCancel(parent)

	return &Client{
		config:            config,
		logger:            logger,
		operationMetadata: make(map[string]OperationMetadata),
		ctx:               ctx,
		cancel:            cancel,
		httpClient:        httpClient,
	}
}

// Close closes the MCP client session
func (c *Client) Close() error {
	c.cancel()
	if c.sessionCancel != nil {
		c.sessionCancel()
	}
	if c.session != nil {
		return c.session.Close()
	}
	return nil
}

// closeSessionLocked tears down the current session and its backing context.
// Callers must hold c.mu.
func (c *Client) closeSessionLocked() {
	if c.session != nil {
		c.session.Close()
		c.session = nil
	}
	if c.sessionCancel != nil {
		c.sessionCancel()
		c.sessionCancel = nil
	}
}

// connectSession dials the transport and installs the resulting session.
// Callers must hold c.mu. The session context is rooted at the client context
// (plus the caller's user identity) and is NOT cancelled when this returns —
// the SSE transport keeps its event stream on that context, so it lives until
// the session is replaced or the client closes. The dial timeout is enforced
// by a timer that cancels the context only if the handshake is still pending.
func (c *Client) connectSession(callerCtx context.Context, transport mcpsdk.Transport) error {
	connectCtx, cancel := context.WithCancel(mergeUserCtx(c.ctx, callerCtx))
	dialTimer := time.AfterFunc(connectDialTimeout, cancel)

	session, err := c.mcpClient.Connect(connectCtx, transport, nil)
	dialTimer.Stop()
	if err != nil {
		cancel()
		return err
	}
	c.session = session
	c.sessionCancel = cancel
	c.sessionCreatedAt = time.Now()
	return nil
}

// connectMCP establishes a connection to an MCP server using the SDK.
// callerCtx only contributes the per-user identity for the connection
// handshake of OAuth-enabled servers; the session lifetime stays rooted at
// the client context. Pass context.Background() for system-level connects.
// newSDKClient builds the SDK client with the notification handler wired in.
// The handler is advisory: a transport that cannot deliver server-initiated
// messages (both streamable-http transports disable standalone SSE) simply
// never calls it, and unknown-tool recovery still repairs the catalog.
func (c *Client) newSDKClient() *mcpsdk.Client {
	return mcpsdk.NewClient(&mcpsdk.Implementation{
		Name:    "consensys-asko11y-app",
		Version: "1.0.0",
	}, &mcpsdk.ClientOptions{
		ToolListChangedHandler: c.onToolListChanged,
	})
}

// onToolListChanged marks the catalog dirty for the next listing. It runs on
// the SDK's connection reader, so it must not take a lock and must not do I/O:
// the re-list belongs to the next ListToolsWithContext.
func (c *Client) onToolListChanged(context.Context, *mcpsdk.ToolListChangedRequest) {
	c.toolsDirty.Store(true)
}

func (c *Client) connectMCP(callerCtx context.Context) error {
	c.mu.Lock()
	defer c.mu.Unlock()

	if c.session != nil {
		return nil // Already connected
	}

	// Create MCP client
	c.mcpClient = c.newSDKClient()

	httpClient := c.httpClientWithHeaders()

	var transport mcpsdk.Transport
	var err error

	switch c.config.Type {
	case "sse":
		transport = &mcpsdk.SSEClientTransport{
			Endpoint:   c.config.URL,
			HTTPClient: c.transportHTTPClient(httpClient),
		}
	case "streamable-http", "http+streamable":
		transport = &mcpsdk.StreamableClientTransport{
			Endpoint:             c.config.URL,
			HTTPClient:           c.transportHTTPClient(httpClient),
			MaxRetries:           3,
			DisableStandaloneSSE: true,
		}
	case "standard":
		// For standard MCP, we'll use SSE as fallback or custom implementation
		// The SDK doesn't have a generic HTTP JSON-RPC transport
		return fmt.Errorf("standard MCP type requires custom implementation")
	case "openapi":
		// OpenAPI is handled separately
		return nil
	default:
		return fmt.Errorf("unsupported MCP transport type: %s", c.config.Type)
	}

	if err = c.connectSession(callerCtx, transport); err != nil {
		return fmt.Errorf("failed to connect to MCP server: %w", RedactError(err))
	}

	c.logger.Debug("Connected to MCP server", "type", c.config.Type, "url", RedactURL(c.config.URL))
	return nil
}

// forceReconnect tears down the current session and re-establishes it. Safe
// to call from the health monitor between user requests so the next CallTool
// hits a fresh session instead of a dead one. Dedupes against reconnects that
// already happened via the on-call path in the last forceReconnectMinInterval.
func (c *Client) forceReconnect() error {
	c.mu.Lock()
	fresh := !c.sessionCreatedAt.IsZero() && time.Since(c.sessionCreatedAt) < forceReconnectMinInterval
	if fresh {
		c.mu.Unlock()
		c.logger.Debug("forceReconnect skipped: session recently refreshed", "server", c.config.ID)
		return nil
	}
	c.closeSessionLocked()
	c.mu.Unlock()

	// connectMCP takes c.mu internally; do not hold it across this call.
	return c.connectMCP(context.Background())
}

const connectDialTimeout = 10 * time.Second

// defaultToolCallTimeout bounds a single MCP tool call when the server's
// ServerConfig.TimeoutSeconds is unset. It matches the historical hard-coded
// value so existing configs behave identically until they opt into a longer
// budget.
const defaultToolCallTimeout = 30 * time.Second

// toolCallTimeout resolves the per-call budget: the server's configured
// timeout when set, the package default otherwise.
func (c *Client) toolCallTimeout() time.Duration {
	if c.config.TimeoutSeconds > 0 {
		return time.Duration(c.config.TimeoutSeconds) * time.Second
	}
	return defaultToolCallTimeout
}

// forceReconnectMinInterval is the dedupe window that prevents the health
// monitor from thrashing a session that the on-call retry path just refreshed.
const forceReconnectMinInterval = 5 * time.Second

func (c *Client) baseTransport() http.RoundTripper {
	if c.httpClient.Transport != nil {
		return c.httpClient.Transport
	}
	return http.DefaultTransport
}

func (c *Client) sdkHTTPClientWithTransport(transport http.RoundTripper) *http.Client {
	client := *c.httpClient
	client.Transport = &tracePropagationTransport{base: transport}
	return &client
}

// transportHTTPClient adapts an HTTP client for the configured transport.
// http.Client.Timeout bounds the whole exchange including the response body,
// which would sever an SSE event stream after the timeout elapses — so for
// SSE servers the copy gets no client-level timeout (dialing stays bounded by
// the SDK dial timeout and connectDialTimeout).
//
// For streamable-http the copy's timeout is set to the server's tool-call
// budget: the budget wraps the CallTool context, but http.Client.Timeout
// would still abort the whole exchange at the shared client's 30s, so a
// provisioned 90s budget never took effect without this. Clamping to the
// budget (rather than zeroing it, as SSE does) keeps a hard bound on the
// SDK initialize handshake too, which not every connect path deadlines.
func (c *Client) transportHTTPClient(client *http.Client) *http.Client {
	switch c.config.Type {
	case "sse":
		if client.Timeout == 0 {
			return client
		}
		clone := *client
		clone.Timeout = 0
		return &clone
	case "streamable-http", "http+streamable":
		if budget := c.toolCallTimeout(); client.Timeout != budget {
			clone := *client
			clone.Timeout = budget
			return &clone
		}
	}
	return client
}

func (c *Client) httpClientWithHeaders() *http.Client {
	needsHeaders := len(c.config.Headers) > 0
	needsOAuth := c.config.OAuth != nil && c.perUserToken != nil
	if !needsHeaders && !needsOAuth {
		return c.httpClient
	}
	transport := c.baseTransport()
	if needsHeaders {
		transport = &configHeaderRoundTripper{
			base:              transport,
			headers:           c.config.Headers,
			skipAuthorization: c.config.OAuth != nil,
		}
	}
	return c.sdkHTTPClientWithTransport(c.wrapPerUserToken(transport))
}

// wrapPerUserToken layers the per-user OAuth round tripper on top of the
// given transport when this server authenticates users individually.
func (c *Client) wrapPerUserToken(transport http.RoundTripper) http.RoundTripper {
	if c.config.OAuth == nil || c.perUserToken == nil {
		return transport
	}
	return &userTokenRoundTripper{
		base:     transport,
		serverID: c.config.ID,
		provider: c.perUserToken,
	}
}

type configHeaderRoundTripper struct {
	base    http.RoundTripper
	headers map[string]string
	// skipAuthorization is set for OAuth-enabled servers: the per-user token
	// round tripper owns the Authorization header there.
	skipAuthorization bool
}

func (t *configHeaderRoundTripper) RoundTrip(req *http.Request) (*http.Response, error) {
	req = req.Clone(req.Context())
	for key, value := range t.headers {
		if strings.EqualFold(key, "Host") {
			req.Host = value
		} else if t.skipAuthorization && strings.EqualFold(key, "Authorization") {
			continue
		} else {
			req.Header.Set(key, value)
		}
	}
	return t.base.RoundTrip(req)
}

// connectMCPWithOrgContext establishes a connection to an MCP server with a custom HTTP client that includes org headers.
// This function always forces a reconnection to ensure the org headers are applied, even if a session already exists.
// Headers forwarded to all MCP servers:
//   - X-Grafana-Org-Id: Grafana's numeric organization ID
//   - X-Scope-OrgID: Tenant identifier (scopeOrgId takes priority over orgName)
//
// callerCtx contributes the per-user identity for OAuth-enabled servers (see
// connectMCP); the session lifetime stays rooted at the client context.
func (c *Client) connectMCPWithOrgContext(callerCtx context.Context, orgID string, orgName string, scopeOrgId string) error {
	c.mu.Lock()
	defer c.mu.Unlock()

	// Always close existing session to ensure we reconnect with the new org context headers.
	// This prevents race conditions where a stale session without org headers could be reused.
	if c.session != nil {
		c.logger.Debug("Closing existing session to reconnect with org context", "orgID", orgID, "orgName", orgName, "scopeOrgId", scopeOrgId)
	}
	c.closeSessionLocked()

	// Create MCP client
	c.mcpClient = c.newSDKClient()

	customHTTPClient := c.sdkHTTPClientWithTransport(c.wrapPerUserToken(&customRoundTripper{
		base:       c.baseTransport(),
		orgID:      orgID,
		orgName:    orgName,
		scopeOrgId: scopeOrgId,
		config:     c.config,
	}))

	var transport mcpsdk.Transport
	var err error

	switch c.config.Type {
	case "sse":
		transport = &mcpsdk.SSEClientTransport{
			Endpoint:   c.config.URL,
			HTTPClient: c.transportHTTPClient(customHTTPClient),
		}
	case "streamable-http", "http+streamable":
		transport = &mcpsdk.StreamableClientTransport{
			Endpoint:             c.config.URL,
			HTTPClient:           c.transportHTTPClient(customHTTPClient),
			MaxRetries:           3,
			DisableStandaloneSSE: true,
		}
	case "standard":
		return fmt.Errorf("standard MCP type requires custom implementation")
	case "openapi":
		return nil
	default:
		return fmt.Errorf("unsupported MCP transport type: %s", c.config.Type)
	}

	if err = c.connectSession(callerCtx, transport); err != nil {
		return fmt.Errorf("failed to connect to MCP server with org context: %w", RedactError(err))
	}

	c.logger.Debug("Connected to MCP server with org context", "type", c.config.Type, "url", RedactURL(c.config.URL), "orgID", orgID, "orgName", orgName, "scopeOrgId", scopeOrgId)
	return nil
}

// ListTools fetches tools from the MCP server
func (c *Client) ListTools() ([]Tool, error) {
	return c.ListToolsWithContext(context.Background())
}

// ListToolsWithContext fetches tools using the caller's context for identity.
// For OAuth-enabled servers the user ID carried by ctx (mcp.WithUserID) lets
// the connection handshake and tools/list authenticate as that user — an
// anonymous probe would be rejected by providers that gate discovery.
func (c *Client) ListToolsWithContext(ctx context.Context) ([]Tool, error) {
	c.mu.RLock()
	if c.tools != nil && !c.toolsStale && !c.toolsDirty.Load() {
		cached := c.tools
		c.mu.RUnlock()
		return cached, nil
	}
	c.mu.RUnlock()

	// OpenAPI and standard clients have no catalog-refresh protocol, so they
	// keep the plain list-and-publish path.
	if !c.supportsCatalogRefresh() {
		return c.listAndPublish(ctx)
	}

	// Every MCP miss goes through refreshTools so one set of guards applies on
	// all paths: single-flight under refreshMu, an empty listing is rejected,
	// and a failed listing never replaces the last known-good catalog.
	refreshed, err := c.refreshTools(ctx, 0)
	if refreshed {
		c.mu.RLock()
		tools := c.tools
		c.mu.RUnlock()
		return tools, nil
	}

	// The re-list failed. Serve the last known-good catalog: a health probe
	// must not flap and a run must not start with no tools (FR-007, FR-008).
	c.mu.RLock()
	cached := c.tools
	c.mu.RUnlock()
	if cached != nil {
		c.logger.Debug("mcp catalog refresh failed; serving cached tools",
			"server", c.config.ID, "tools", len(cached), "error", sanitizeError(err))
		return cached, nil
	}
	if err == nil {
		err = fmt.Errorf("failed to list tools for server %s", c.config.ID)
	}
	return nil, err
}

// listAndPublish fetches the catalog from the server, applies the server-ID
// prefix, and publishes it under c.mu. It is the only path that publishes,
// so every publication bumps catalogGen and clears both stale flags.
func (c *Client) listAndPublish(ctx context.Context) ([]Tool, error) {
	tools, err := c.fetchTools(ctx)
	if err != nil {
		return nil, err
	}
	return c.publishTools(tools), nil
}

// fetchTools lists the server's catalog and returns it with every tool name
// prefixed by the server ID. The caller owns the returned slice.
func (c *Client) fetchTools(ctx context.Context) ([]Tool, error) {
	var tools []Tool
	var err error

	if c.listTools != nil {
		tools, err = c.listTools(ctx)
	} else {
		switch c.config.Type {
		case "openapi":
			tools, err = c.listOpenAPITools(ctx)
		case "sse", "streamable-http", "http+streamable":
			tools, err = c.listMCPTools(ctx)
		default:
			// Fallback to standard MCP protocol
			tools, err = c.listStandardTools(ctx)
		}
	}
	if err != nil {
		return nil, err
	}

	// Prefix tool names with server ID to avoid conflicts. Copy first: the
	// published slice must never share backing storage with a caller's slice.
	prefixed := make([]Tool, len(tools))
	for i := range tools {
		prefixed[i] = tools[i]
		prefixed[i].Name = fmt.Sprintf("%s_%s", c.config.ID, tools[i].Name)
	}
	return prefixed, nil
}

// publishTools installs a freshly listed catalog. The slice is immutable once
// published: readers copy the header under RLock and never touch its elements.
func (c *Client) publishTools(tools []Tool) []Tool {
	c.mu.Lock()
	c.tools = tools
	c.catalogGen++
	c.toolsStale = false
	c.mu.Unlock()

	// The dirty flag is advisory and is cleared only here, once a listing that
	// started after the notification has been published.
	c.toolsDirty.Store(false)

	return tools
}

// normalizeJSONSchema ensures the schema has proper JSON Schema structure
// LiteLLM expects schemas to have at least type and properties fields as objects, not null
func normalizeJSONSchema(schema map[string]interface{}) map[string]interface{} {
	if schema == nil {
		schema = make(map[string]interface{})
	}

	// Ensure type is set
	if _, hasType := schema["type"]; !hasType {
		schema["type"] = "object"
	}

	// Ensure properties exists and is an object (not null)
	properties, hasProperties := schema["properties"]
	if !hasProperties || properties == nil {
		schema["properties"] = make(map[string]interface{})
	}

	// Ensure required is an array if it exists
	if required, hasRequired := schema["required"]; hasRequired {
		if required == nil {
			schema["required"] = []string{}
		}
	}

	// Recursively normalize nested $defs if they exist
	if defs, hasDefs := schema["$defs"].(map[string]interface{}); hasDefs {
		normalizedDefs := make(map[string]interface{})
		for key, def := range defs {
			if defMap, ok := def.(map[string]interface{}); ok {
				normalizedDefs[key] = normalizeJSONSchema(defMap)
			} else {
				normalizedDefs[key] = def
			}
		}
		schema["$defs"] = normalizedDefs
	}

	return schema
}

func schemaToMap(schema interface{}) map[string]interface{} {
	if schema == nil {
		return nil
	}
	schemaBytes, err := json.Marshal(schema)
	if err != nil {
		return nil
	}
	var out map[string]interface{}
	if err := json.Unmarshal(schemaBytes, &out); err != nil {
		return nil
	}
	return normalizeJSONSchema(out)
}

// listMCPTools lists tools using the MCP SDK
func (c *Client) listMCPTools(callerCtx context.Context) ([]Tool, error) {
	if err := c.connectMCP(callerCtx); err != nil {
		return nil, err
	}

	ctx, cancel := context.WithTimeout(mergeUserCtx(c.ctx, callerCtx), 10*time.Second)
	defer cancel()

	result, err := c.session.ListTools(ctx, &mcpsdk.ListToolsParams{})
	if err != nil {
		return nil, fmt.Errorf("failed to list tools: %w", RedactError(err))
	}

	// Convert SDK tools to our Tool type
	tools := make([]Tool, len(result.Tools))
	for i, sdkTool := range result.Tools {
		inputSchema := schemaToMap(sdkTool.InputSchema)
		if inputSchema == nil {
			inputSchema = normalizeJSONSchema(nil)
		}
		outputSchema := schemaToMap(sdkTool.OutputSchema)

		var annotations *ToolAnnotations
		if sdkTool.Annotations != nil {
			annotations = &ToolAnnotations{
				ReadOnlyHint:    boolPtrTrueOnly(sdkTool.Annotations.ReadOnlyHint),
				DestructiveHint: sdkTool.Annotations.DestructiveHint,
				IdempotentHint:  boolPtrTrueOnly(sdkTool.Annotations.IdempotentHint),
				OpenWorldHint:   sdkTool.Annotations.OpenWorldHint,
				Title:           sdkTool.Annotations.Title,
			}
		}

		tools[i] = Tool{
			Name:         sdkTool.Name,
			Title:        sdkTool.Title,
			Description:  sdkTool.Description,
			InputSchema:  inputSchema,
			OutputSchema: outputSchema,
			Annotations:  annotations,
		}
	}

	return tools, nil
}

// CallTool calls a tool on the MCP server
func (c *Client) CallTool(toolName string, arguments map[string]interface{}) (*CallToolResult, error) {
	return c.CallToolWithContext(context.Background(), toolName, arguments, "", "", "")
}

// CallToolWithContext calls a tool with org headers. ctx carries per-request
// values — notably the Grafana user ID (mcp.WithUserID) that OAuth-enabled
// servers need to inject the caller's bearer token.
func (c *Client) CallToolWithContext(ctx context.Context, toolName string, arguments map[string]interface{}, orgID string, orgName string, scopeOrgId string) (*CallToolResult, error) {
	// Remove server ID prefix from tool name
	originalName := strings.TrimPrefix(toolName, c.config.ID+"_")

	switch c.config.Type {
	case "openapi":
		return c.callOpenAPIToolWithContext(ctx, originalName, arguments, orgID, orgName, scopeOrgId)
	case "sse", "streamable-http", "http+streamable":
		return c.callMCPToolWithContext(ctx, originalName, arguments, orgID, orgName, scopeOrgId)
	default:
		// Fallback to standard MCP protocol
		return c.callStandardTool(ctx, originalName, arguments)
	}
}

// retrySchedule is the fixed exponential backoff used to retry MCP tool calls
// after transport errors. We make one initial attempt plus one retry per entry
// in this schedule, upper-bounded at ~1.1s worst case so the user-visible delay
// stays small while giving the MCP sidecar a chance to recover from transient
// EOF / connection-refused blips.
var retrySchedule = []time.Duration{
	100 * time.Millisecond,
	300 * time.Millisecond,
	700 * time.Millisecond,
}

// jitteredDuration applies symmetric jitter of ±fraction around base.
// e.g. jitteredDuration(100ms, 0.30) returns a value in [70ms, 130ms].
//
// The jitter is drawn from crypto/rand. math/rand is a weak generator (gosec
// G404) and a single non-deterministic draw is cheap: the retry schedule runs
// at most three times per tool call.
func jitteredDuration(base time.Duration, fraction float64) time.Duration {
	if fraction <= 0 {
		return base
	}
	const max = int64(1) << 62
	n, err := rand.Int(rand.Reader, big.NewInt(max))
	if err != nil {
		return base
	}
	// Map [0, max) onto [-1, 1).
	unit := float64(n.Int64())/float64(max)*2 - 1
	return time.Duration(float64(base) * (1 + unit*fraction))
}

// callToolOncer is the inner function signature used for retry. Declared as a
// type so tests can inject a stub without spinning up a streamable-http server.
type callToolOncer func(ctx context.Context, toolName string, arguments map[string]interface{}, orgID, orgName, scopeOrgId string) (*CallToolResult, error)

// callMCPToolWithContext wraps the retry loop with one catalog refresh when
// the server rejects the tool name. See callToolWithCatalogRefresh.
func (c *Client) callMCPToolWithContext(ctx context.Context, toolName string, arguments map[string]interface{}, orgID string, orgName string, scopeOrgId string) (*CallToolResult, error) {
	return c.callToolWithCatalogRefresh(ctx, c.callMCPToolOnce, toolName, arguments, orgID, orgName, scopeOrgId)
}

// callToolWithCatalogRefresh runs a tool call and repairs a stale catalog when
// the server answers "unknown tool".
//
// A server upgraded in place renames tools while this process keeps the old
// list. On that failure the catalog is re-listed once for that server and the
// call is retried exactly once against the refreshed list. The transport retry
// loop stays a separate layer: an unknown-tool error classifies as a protocol
// error, so it never enters that loop.
func (c *Client) callToolWithCatalogRefresh(ctx context.Context, once callToolOncer, toolName string, arguments map[string]interface{}, orgID, orgName, scopeOrgId string) (*CallToolResult, error) {
	gen := c.catalogGeneration()

	result, err := c.callMCPToolWithRetry(ctx, once, toolName, arguments, orgID, orgName, scopeOrgId)
	if err == nil || !isUnknownToolError(err) {
		return result, err
	}

	// The OpenAPI and standard paths keep their behaviour, including the
	// error text: no refresh, no retry, no hint.
	if !c.supportsCatalogRefresh() {
		return result, err
	}

	// A failed refresh is logged inside refreshTools. The user sees the
	// original call error, never a fabricated result and never a hint: the
	// catalog did not change, so any "now provides" list would just repeat
	// the name that was refused.
	refreshed, _ := c.refreshTools(ctx, gen)
	if !refreshed {
		return result, err
	}

	result, err = c.callMCPToolWithRetry(ctx, once, toolName, arguments, orgID, orgName, scopeOrgId)
	if err != nil && isUnknownToolError(err) {
		return result, c.enrichUnknownToolError(err, toolName)
	}
	return result, err
}

func (c *Client) callMCPToolWithRetry(ctx context.Context, once callToolOncer, toolName string, arguments map[string]interface{}, orgID, orgName, scopeOrgId string) (*CallToolResult, error) {
	var lastErr error
	maxAttempts := len(retrySchedule) + 1 // initial try + one retry per backoff slot
	for attempt := 0; attempt < maxAttempts; attempt++ {
		result, err := once(ctx, toolName, arguments, orgID, orgName, scopeOrgId)
		if err == nil {
			return result, nil
		}
		lastErr = err
		if c.ctx != nil && c.ctx.Err() != nil {
			return nil, c.ctx.Err()
		}
		kind := ClassifyError(c.ctx, err)
		if kind != ErrKindTransport {
			return nil, err
		}
		if attempt == maxAttempts-1 {
			break
		}
		wait := jitteredDuration(retrySchedule[attempt], 0.30)
		c.logger.Warn("mcp retry",
			"server", c.config.ID,
			"tool", toolName,
			"attempt", attempt+1,
			"wait_ms", wait.Milliseconds(),
			"error", sanitizeError(err))
		if c.ctx != nil {
			select {
			case <-time.After(wait):
			case <-c.ctx.Done():
				return nil, c.ctx.Err()
			}
		} else {
			time.Sleep(wait)
		}
	}
	return nil, &TransportError{Err: RedactError(lastErr)}
}

// callMCPToolOnce executes a single tool call against the MCP session. The
// existing inline "connection closed / client is closing" one-shot reconnect
// is preserved here because it reuses the already-locked session path and has
// been proven safe in production. The outer retry wrapper adds attempts on
// top — these are two independent reliability layers.
func (c *Client) callMCPToolOnce(callerCtx context.Context, toolName string, arguments map[string]interface{}, orgID string, orgName string, scopeOrgId string) (*CallToolResult, error) {
	// Track whether we're using org context for potential reconnection
	// Forward org headers to all MCP servers (not just specific ones)
	useOrgContext := orgID != "" || orgName != "" || scopeOrgId != ""

	// Reconnect with custom HTTP client that includes org headers.
	// connectMCPWithOrgContext handles closing the existing session atomically to prevent race conditions.
	if useOrgContext {
		c.logger.Debug("Calling tool with org context", "server", c.config.ID, "tool", toolName, "orgID", orgID, "orgName", orgName, "scopeOrgId", scopeOrgId)

		if err := c.connectMCPWithOrgContext(callerCtx, orgID, orgName, scopeOrgId); err != nil {
			c.logger.Error("Failed to connect to server with org context", "server", c.config.ID, "error", sanitizeError(err))
			return nil, err
		}
	} else {
		if err := c.connectMCP(callerCtx); err != nil {
			return nil, err
		}
	}

	// Capture session reference safely under lock to prevent race conditions.
	// Another goroutine could close the session via connectMCPWithOrgContext between
	// when we established the connection and when we use it.
	c.mu.RLock()
	session := c.session
	c.mu.RUnlock()

	if session == nil {
		return nil, fmt.Errorf("session not established for tool call")
	}

	// The caller ctx contributes per-request values (Grafana user ID for
	// OAuth token injection); the timeout stays rooted at the client ctx so
	// the session outlives short-lived caller contexts. mergeUserCtx copies
	// only known values, dropping the caller's active span (mcp_tool_call) —
	// re-attach it explicitly so trace propagation can parent the MCP
	// server's span onto the caller's trace.
	ctx, cancel := context.WithTimeout(withCallerSpan(mergeUserCtx(c.ctx, callerCtx), callerCtx), c.toolCallTimeout())
	defer cancel()

	result, err := session.CallTool(ctx, &mcpsdk.CallToolParams{
		Name:      toolName,
		Arguments: arguments,
	})
	if err != nil {
		// If the call failed due to connection issues, try to reconnect once
		if strings.Contains(err.Error(), "connection closed") || strings.Contains(err.Error(), "client is closing") {
			c.logger.Warn("Connection closed, attempting to reconnect", "error", sanitizeError(err), "server", c.config.ID)

			// Try to reconnect - use the same connection method as the original call
			// to preserve org context headers if they were used
			var reconnectErr error
			if useOrgContext {
				// connectMCPWithOrgContext handles session cleanup atomically
				reconnectErr = c.connectMCPWithOrgContext(callerCtx, orgID, orgName, scopeOrgId)
			} else {
				// Clear the session to force reconnection
				c.mu.Lock()
				c.closeSessionLocked()
				c.mu.Unlock()
				reconnectErr = c.connectMCP(callerCtx)
			}

			if reconnectErr != nil {
				c.logger.Error("Failed to reconnect after connection closed", "error", sanitizeError(reconnectErr), "server", c.config.ID)
				return nil, fmt.Errorf("failed to reconnect: %w", RedactError(reconnectErr))
			}

			// Capture session reference safely under lock after reconnection
			c.mu.RLock()
			session = c.session
			c.mu.RUnlock()

			if session == nil {
				return nil, fmt.Errorf("session not established after reconnection")
			}

			retryCtx, retryCancel := context.WithTimeout(withCallerSpan(mergeUserCtx(c.ctx, callerCtx), callerCtx), c.toolCallTimeout())
			defer retryCancel()

			result, err = session.CallTool(retryCtx, &mcpsdk.CallToolParams{
				Name:      toolName,
				Arguments: arguments,
			})
			if err != nil {
				c.logger.Error("Failed to call tool after reconnection", "error", sanitizeError(err), "server", c.config.ID, "tool", toolName)
				return nil, fmt.Errorf("failed to call tool after reconnection: %w", RedactError(err))
			}
		} else {
			c.logger.Error("Failed to call tool", "error", sanitizeError(err), "server", c.config.ID, "tool", toolName)
			return nil, fmt.Errorf("failed to call tool: %w", RedactError(err))
		}
	}

	// Log successful tool call with org context
	if useOrgContext {
		c.logger.Debug("Successfully called tool with org context", "server", c.config.ID, "tool", toolName, "orgID", orgID, "orgName", orgName, "scopeOrgId", scopeOrgId)
	}

	// Convert SDK result to our CallToolResult type
	content := make([]ContentBlock, len(result.Content))
	for i, sdkContent := range result.Content {
		// The SDK content is an interface, we need to type assert
		switch c := sdkContent.(type) {
		case *mcpsdk.TextContent:
			content[i] = ContentBlock{
				Type: "text",
				Text: c.Text,
			}
		case *mcpsdk.ImageContent:
			content[i] = imageContentBlock(c)
		case *mcpsdk.AudioContent:
			content[i] = audioContentBlock(c)
		case *mcpsdk.ResourceLink:
			content[i] = ContentBlock{
				Type:        "resource_link",
				URI:         c.URI,
				Name:        c.Name,
				Title:       c.Title,
				Description: c.Description,
				MimeType:    c.MIMEType,
			}
		case *mcpsdk.EmbeddedResource:
			block := ContentBlock{Type: "resource"}
			if c.Resource != nil {
				block.Resource = map[string]interface{}{
					"uri":      c.Resource.URI,
					"mimeType": c.Resource.MIMEType,
					"text":     c.Resource.Text,
					"blob":     string(c.Resource.Blob),
				}
			}
			content[i] = block
		default:
			// Unknown content type
			content[i] = ContentBlock{
				Type: "text",
				Text: "[Unknown content type]",
			}
		}
	}

	return &CallToolResult{
		Content:           content,
		StructuredContent: result.StructuredContent,
		IsError:           result.IsError,
	}, nil
}

func imageContentBlock(content *mcpsdk.ImageContent) ContentBlock {
	return ContentBlock{
		Type:     "image",
		Data:     base64.StdEncoding.EncodeToString(content.Data),
		MimeType: content.MIMEType,
	}
}

func audioContentBlock(content *mcpsdk.AudioContent) ContentBlock {
	return ContentBlock{
		Type:     "audio",
		Data:     base64.StdEncoding.EncodeToString(content.Data),
		MimeType: content.MIMEType,
	}
}

// listOpenAPITools lists tools from an OpenAPI specification
func (c *Client) listOpenAPITools(ctx context.Context) ([]Tool, error) {
	specURL := c.config.URL
	if !strings.HasSuffix(specURL, "/openapi.json") {
		if strings.HasSuffix(specURL, "/") {
			specURL += "openapi.json"
		} else {
			specURL += "/openapi.json"
		}
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, specURL, nil)
	if err != nil {
		return nil, fmt.Errorf("failed to create request: %w", err)
	}

	for key, value := range c.config.Headers {
		req.Header.Set(key, value)
	}

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("failed to fetch OpenAPI spec: %w", RedactError(err))
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		drainBounded(resp.Body)
		return nil, fmt.Errorf("failed to fetch OpenAPI spec: status %d", resp.StatusCode)
	}

	var spec map[string]interface{}
	if err := json.NewDecoder(io.LimitReader(resp.Body, effectiveResponseLimit(ctx))).Decode(&spec); err != nil {
		return nil, fmt.Errorf("failed to decode OpenAPI spec: %w", err)
	}

	// Store spec for validation
	c.mu.Lock()
	c.openAPISpec = spec
	c.mu.Unlock()

	paths, ok := spec["paths"].(map[string]interface{})
	if !ok {
		return nil, fmt.Errorf("invalid OpenAPI spec: no paths found")
	}

	var tools []Tool
	for path, pathItem := range paths {
		pathItemMap, ok := pathItem.(map[string]interface{})
		if !ok {
			continue
		}

		for method, operation := range pathItemMap {
			if !isHTTPMethod(method) {
				continue
			}

			operationMap, ok := operation.(map[string]interface{})
			if !ok {
				continue
			}

			operationID, ok := operationMap["operationId"].(string)
			if !ok {
				continue
			}

			description := ""
			if desc, ok := operationMap["description"].(string); ok {
				description = desc
			} else if summary, ok := operationMap["summary"].(string); ok {
				description = summary
			}

			// Build input schema from parameters and request body
			schema := c.buildInputSchema(spec, operationMap)

			tools = append(tools, Tool{
				Name:        operationID,
				Description: description,
				InputSchema: schema,
				Annotations: openAPIToolAnnotations(method),
			})

			// Store operation metadata
			c.mu.Lock()
			c.operationMetadata[operationID] = OperationMetadata{
				Path:   path,
				Method: strings.ToUpper(method),
			}
			c.mu.Unlock()
		}
	}

	return tools, nil
}

// buildInputSchema builds an input schema from OpenAPI operation
func (c *Client) buildInputSchema(spec map[string]interface{}, operation map[string]interface{}) map[string]interface{} {
	schema := map[string]interface{}{
		"type":       "object",
		"properties": make(map[string]interface{}),
	}
	var required []string

	// Add parameters (query, path, header)
	if params, ok := operation["parameters"].([]interface{}); ok {
		properties := schema["properties"].(map[string]interface{})
		for _, param := range params {
			paramMap, ok := param.(map[string]interface{})
			if !ok {
				continue
			}

			name, _ := paramMap["name"].(string)
			if paramSchema, ok := paramMap["schema"].(map[string]interface{}); ok {
				properties[name] = paramSchema
			}

			if req, ok := paramMap["required"].(bool); ok && req {
				required = append(required, name)
			}
		}
	}

	// Add request body schema
	if requestBody, ok := operation["requestBody"].(map[string]interface{}); ok {
		if content, ok := requestBody["content"].(map[string]interface{}); ok {
			if jsonContent, ok := content["application/json"].(map[string]interface{}); ok {
				if schemaRef, ok := jsonContent["schema"].(map[string]interface{}); ok {
					// Resolve $ref if present
					var bodySchema map[string]interface{}
					if ref, ok := schemaRef["$ref"].(string); ok {
						bodySchema = c.resolveRef(spec, ref)
						if bodySchema == nil {
							c.logger.Warn("Failed to resolve schema reference", "ref", ref)
							bodySchema = schemaRef
						}
					} else {
						bodySchema = schemaRef
					}

					if props, ok := bodySchema["properties"].(map[string]interface{}); ok {
						properties := schema["properties"].(map[string]interface{})
						for k, v := range props {
							properties[k] = v
						}
					}

					if req, ok := bodySchema["required"].([]interface{}); ok {
						for _, r := range req {
							if reqStr, ok := r.(string); ok {
								required = append(required, reqStr)
							}
						}
					}
				}
			}
		}
	}

	if len(required) > 0 {
		schema["required"] = required
	}

	return schema
}

// listStandardTools lists tools from a standard MCP server
func (c *Client) listStandardTools(ctx context.Context) ([]Tool, error) {
	url := c.config.URL
	if !strings.HasSuffix(url, "/") {
		url += "/"
	}
	url += "mcp/list-tools"

	reqBody := MCPRequest{
		JSONRPC: "2.0",
		ID:      1,
		Method:  "tools/list",
		Params:  json.RawMessage(`{}`),
	}

	body, err := json.Marshal(reqBody)
	if err != nil {
		return nil, fmt.Errorf("failed to marshal request: %w", err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(body))
	if err != nil {
		return nil, fmt.Errorf("failed to create request: %w", err)
	}

	req.Header.Set("Content-Type", "application/json")
	for key, value := range c.config.Headers {
		req.Header.Set(key, value)
	}

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("failed to list tools: %w", RedactError(err))
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		drainBounded(resp.Body)
		return nil, fmt.Errorf("failed to list tools: status %d", resp.StatusCode)
	}

	var result struct {
		Tools []Tool `json:"tools"`
	}

	if err := json.NewDecoder(io.LimitReader(resp.Body, effectiveResponseLimit(ctx))).Decode(&result); err != nil {
		return nil, fmt.Errorf("failed to decode response: %w", err)
	}

	return result.Tools, nil
}

func (c *Client) validateOpenAPIArguments(toolName string, arguments map[string]interface{}) error {
	c.mu.RLock()
	spec := c.openAPISpec
	opMetadata := c.operationMetadata[toolName]
	c.mu.RUnlock()

	if spec == nil {
		return nil
	}

	// Navigate to the operation in the spec
	paths, ok := spec["paths"].(map[string]interface{})
	if !ok {
		return nil
	}

	pathItem, ok := paths[opMetadata.Path].(map[string]interface{})
	if !ok {
		return nil
	}

	operation, ok := pathItem[strings.ToLower(opMetadata.Method)].(map[string]interface{})
	if !ok {
		return nil
	}

	// Get the request body schema
	requestBody, ok := operation["requestBody"].(map[string]interface{})
	if !ok {
		return nil
	}

	content, ok := requestBody["content"].(map[string]interface{})
	if !ok {
		return nil
	}

	jsonContent, ok := content["application/json"].(map[string]interface{})
	if !ok {
		return nil
	}

	schemaRef, ok := jsonContent["schema"].(map[string]interface{})
	if !ok {
		return nil
	}

	// Resolve $ref if present
	var schema map[string]interface{}
	if ref, ok := schemaRef["$ref"].(string); ok {
		schema = c.resolveRef(spec, ref)
		if schema == nil {
			return fmt.Errorf("failed to resolve schema reference: %s", ref)
		}
	} else {
		schema = schemaRef
	}

	// Validate required fields
	if required, ok := schema["required"].([]interface{}); ok {
		for _, reqField := range required {
			fieldName, ok := reqField.(string)
			if !ok {
				continue
			}
			if _, exists := arguments[fieldName]; !exists {
				return fmt.Errorf("missing required field: %s", fieldName)
			}
		}
	}

	// Validate and coerce field types
	if properties, ok := schema["properties"].(map[string]interface{}); ok {
		for argName, argValue := range arguments {
			propSchema, ok := properties[argName].(map[string]interface{})
			if !ok {
				continue
			}

			if expectedType, ok := propSchema["type"].(string); ok {
				actualType := getJSONType(argValue)

				// Handle integer coercion: JSON unmarshaling produces float64,
				// but OpenAPI may expect integer
				if expectedType == "integer" && actualType == "number" {
					if floatVal, ok := argValue.(float64); ok {
						// Check if it's a whole number
						if floatVal == float64(int64(floatVal)) {
							// Coerce to integer
							arguments[argName] = int64(floatVal)
							continue
						} else {
							return fmt.Errorf("field %s: expected type integer, got number (not a whole number)", argName)
						}
					}
				}

				// For other types, require exact match
				if actualType != expectedType {
					return fmt.Errorf("field %s: expected type %s, got %s", argName, expectedType, actualType)
				}
			}
		}
	}

	return nil
}

// resolveRef resolves a JSON Schema $ref pointer
func (c *Client) resolveRef(spec map[string]interface{}, ref string) map[string]interface{} {
	if !strings.HasPrefix(ref, "#/") {
		return nil
	}

	parts := strings.Split(strings.TrimPrefix(ref, "#/"), "/")
	current := spec

	for _, part := range parts {
		next, ok := current[part].(map[string]interface{})
		if !ok {
			return nil
		}
		current = next
	}

	return current
}

func getJSONType(value interface{}) string {
	switch value.(type) {
	case string:
		return "string"
	case float64, int, int32, int64:
		return "number"
	case bool:
		return "boolean"
	case []interface{}:
		return "array"
	case map[string]interface{}:
		return "object"
	case nil:
		return "null"
	default:
		return "unknown"
	}
}

// callOpenAPIToolWithContext calls a tool on an OpenAPI server with additional context (e.g., Org ID, Org Name, Scope Org ID)
// Org headers are forwarded to all OpenAPI servers - each server can use whichever headers it needs.
func (c *Client) callOpenAPIToolWithContext(ctx context.Context, toolName string, arguments map[string]interface{}, orgID string, orgName string, scopeOrgId string) (*CallToolResult, error) {
	// Track whether we're using org context
	useOrgContext := orgID != "" || orgName != "" || scopeOrgId != ""

	if useOrgContext {
		c.logger.Debug("Calling OpenAPI tool with org context", "server", c.config.ID, "tool", toolName, "orgID", orgID, "orgName", orgName, "scopeOrgId", scopeOrgId)
	}

	// Strip server ID prefix from tool name to get the original operation ID
	unprefixedName, _ := strings.CutPrefix(toolName, c.config.ID+"_")

	// Get operation metadata using unprefixed name
	c.mu.RLock()
	opMetadata, exists := c.operationMetadata[unprefixedName]
	c.mu.RUnlock()

	if !exists {
		c.mu.RLock()
		available := make([]string, 0, len(c.operationMetadata))
		for k := range c.operationMetadata {
			available = append(available, k)
		}
		c.mu.RUnlock()
		return nil, fmt.Errorf("operation metadata not found for tool: %s (available: %v)", unprefixedName, available)
	}

	// Validate arguments against OpenAPI schema
	if err := c.validateOpenAPIArguments(unprefixedName, arguments); err != nil {
		return nil, fmt.Errorf("argument validation failed: %w", err)
	}

	// Construct the full URL
	// The config.URL already includes any base path (e.g., http://mcpo:8000/time)
	// So we only need to append the operation path
	baseURL := strings.TrimSuffix(c.config.URL, "/")
	url := baseURL + opMetadata.Path

	// Marshal arguments as request body
	body, err := json.Marshal(arguments)
	if err != nil {
		return nil, fmt.Errorf("failed to marshal arguments: %w", err)
	}

	req, err := http.NewRequestWithContext(ctx, opMetadata.Method, url, bytes.NewReader(body))
	if err != nil {
		return nil, fmt.Errorf("failed to create request: %w", err)
	}

	req.Header.Set("Content-Type", "application/json")

	// Forward org headers to all OpenAPI servers - each server can use whichever headers it needs.
	// X-Grafana-Org-Id: Grafana's numeric organization ID
	if orgID != "" {
		req.Header.Set("X-Grafana-Org-Id", orgID)
	}

	// X-Scope-OrgID: Tenant identifier for multi-tenant systems (Mimir/Cortex/Loki)
	// Priority: scopeOrgId (direct value) > orgName (Grafana org name as fallback)
	if scopeOrgId != "" {
		req.Header.Set("X-Scope-OrgID", scopeOrgId)
	} else if orgName != "" {
		req.Header.Set("X-Scope-OrgID", orgName)
	}

	// Add any configured headers (can override the above if needed)
	for key, value := range c.config.Headers {
		req.Header.Set(key, value)
	}

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("failed to call tool: %w", RedactError(err))
	}
	defer resp.Body.Close()

	respBody, err := readBounded(resp.Body, effectiveResponseLimit(ctx))
	if err != nil {
		return nil, fmt.Errorf("failed to read response: %w", err)
	}

	if resp.StatusCode != http.StatusOK {
		return &CallToolResult{
			Content: []ContentBlock{
				{
					Type: "text",
					Text: fmt.Sprintf("Tool call failed with status: %d", resp.StatusCode),
				},
			},
			IsError: true,
		}, nil
	}

	// Log successful tool call with org context
	if useOrgContext {
		c.logger.Debug("Successfully called OpenAPI tool with org context", "server", c.config.ID, "tool", toolName, "orgID", orgID, "orgName", orgName, "scopeOrgId", scopeOrgId)
	}

	return &CallToolResult{
		Content: []ContentBlock{
			{
				Type: "text",
				Text: string(respBody),
			},
		},
	}, nil
}

// callStandardTool calls a tool on a standard MCP server
func (c *Client) callStandardTool(ctx context.Context, toolName string, arguments map[string]interface{}) (*CallToolResult, error) {
	url := c.config.URL
	if !strings.HasSuffix(url, "/") {
		url += "/"
	}
	url += "mcp/call-tool"

	params := CallToolParams{
		Name:      toolName,
		Arguments: arguments,
	}

	paramsJSON, err := json.Marshal(params)
	if err != nil {
		return nil, fmt.Errorf("failed to marshal params: %w", err)
	}

	reqBody := MCPRequest{
		JSONRPC: "2.0",
		ID:      1,
		Method:  "tools/call",
		Params:  paramsJSON,
	}

	body, err := json.Marshal(reqBody)
	if err != nil {
		return nil, fmt.Errorf("failed to marshal request: %w", err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(body))
	if err != nil {
		return nil, fmt.Errorf("failed to create request: %w", err)
	}

	req.Header.Set("Content-Type", "application/json")
	for key, value := range c.config.Headers {
		req.Header.Set(key, value)
	}

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("failed to call tool: %w", RedactError(err))
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		drainBounded(resp.Body)
		return &CallToolResult{
			Content: []ContentBlock{
				{
					Type: "text",
					Text: fmt.Sprintf("Tool call failed with status: %d", resp.StatusCode),
				},
			},
			IsError: true,
		}, nil
	}

	var result CallToolResult
	if err := json.NewDecoder(io.LimitReader(resp.Body, effectiveResponseLimit(ctx))).Decode(&result); err != nil {
		return nil, fmt.Errorf("failed to decode response: %w", err)
	}

	return &result, nil
}

// maxMCPResponseBytes is the hard ceiling for any MCP HTTP response read.
// Grafana's configured response limit wins when it is set and tighter; when it
// is unset (0 means "no limit" in the SDK) this ceiling still applies.
const maxMCPResponseBytes = 32 << 20

// maxMCPErrorDrainBytes bounds the discard drain performed on non-200
// responses so a hostile or broken server cannot stream forever.
const maxMCPErrorDrainBytes = 64 << 10

// effectiveResponseLimit resolves the byte limit for one response read. The
// limit comes from Grafana's per-request config, which the SDK fills from the
// instance settings. The plugin must not touch the environment itself: the
// catalog code rules forbid it. When Grafana sets no limit the hard ceiling
// applies, because the SDK treats 0 as "no limit".
func effectiveResponseLimit(ctx context.Context) int64 {
	limit := config.GrafanaConfigFromContext(ctx).ResponseLimit()
	if limit <= 0 || limit > maxMCPResponseBytes {
		return maxMCPResponseBytes
	}
	return limit
}

// readBounded reads a response body of at most limit bytes and fails when the
// body is larger.
func readBounded(r io.Reader, limit int64) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(r, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, fmt.Errorf("response body exceeds %d bytes", limit)
	}
	return data, nil
}

// drainBounded discards a bounded amount of a response body. Callers still
// own the Close.
func drainBounded(body io.Reader) {
	io.Copy(io.Discard, io.LimitReader(body, maxMCPErrorDrainBytes))
}

const maxErrorLen = 512

// sanitizeError returns a truncated error string safe for logging.
// Uses rune-safe slicing to avoid cutting multi-byte characters.
func sanitizeError(err error) string {
	if err == nil {
		return ""
	}
	msg := RedactError(err).Error()
	runes := []rune(msg)
	if len(runes) > maxErrorLen {
		return string(runes[:maxErrorLen]) + "...(truncated)"
	}
	return msg
}

// isHTTPMethod checks if the given string is a valid HTTP method
func isHTTPMethod(method string) bool {
	methods := []string{"get", "post", "put", "delete", "patch", "options", "head"}
	for _, m := range methods {
		if strings.ToLower(method) == m {
			return true
		}
	}
	return false
}

func openAPIToolAnnotations(method string) *ToolAnnotations {
	upper := strings.ToUpper(method)
	readOnly := upper == "GET" || upper == "HEAD" || upper == "OPTIONS"
	destructive := upper == "DELETE"
	idempotent := readOnly || upper == "PUT" || upper == "DELETE"
	return &ToolAnnotations{
		ReadOnlyHint:    boolPtr(readOnly),
		DestructiveHint: boolPtr(destructive),
		IdempotentHint:  boolPtr(idempotent),
	}
}
