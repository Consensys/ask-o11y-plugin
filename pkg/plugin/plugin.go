package plugin

import (
	"consensys-asko11y-app/pkg/agent"
	"consensys-asko11y-app/pkg/mcp"
	"consensys-asko11y-app/pkg/plugin/oauth"
	"consensys-asko11y-app/pkg/plugin/openapi"
	"consensys-asko11y-app/pkg/rbac"
	"consensys-asko11y-app/pkg/skills"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"hash/fnv"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"go.opentelemetry.io/otel/attribute"

	"github.com/grafana/grafana-plugin-sdk-go/backend"
	"github.com/grafana/grafana-plugin-sdk-go/backend/httpclient"
	"github.com/grafana/grafana-plugin-sdk-go/backend/instancemgmt"
	"github.com/grafana/grafana-plugin-sdk-go/backend/log"
	"github.com/grafana/grafana-plugin-sdk-go/backend/resource/httpadapter"
	"github.com/grafana/grafana-plugin-sdk-go/backend/tracing"
	"github.com/redis/go-redis/v9"
)

const PluginID = "consensys-asko11y-app"

const defaultApprovalTimeout = 30 * time.Minute
const defaultLocalGrafanaPort = 3000

var approvalTimeout = defaultApprovalTimeout

var (
	_ backend.CallResourceHandler   = (*Plugin)(nil)
	_ instancemgmt.InstanceDisposer = (*Plugin)(nil)
	_ backend.CheckHealthHandler    = (*Plugin)(nil)
)

func builtInMCPBaseURL(settings PluginSettings) string {
	if settings.BuiltInMCPBaseURL != "" {
		return strings.TrimRight(settings.BuiltInMCPBaseURL, "/")
	}
	return "http://localhost:3000"
}

func resolveGrafanaURL(settings PluginSettings, cfg *backend.GrafanaCfg) (url, source string) {
	if settings.UseLocalGrafanaURL {
		port := settings.LocalGrafanaPort
		if port == 0 {
			port = defaultLocalGrafanaPort
		}
		return fmt.Sprintf("http://127.0.0.1:%d", port), "plugin-settings.useLocalGrafanaURL"
	}
	if cfg != nil {
		if appURL, err := cfg.AppURL(); err == nil && appURL != "" {
			return strings.TrimRight(appURL, "/"), "GrafanaConfig.AppURL"
		}
	}
	return builtInMCPBaseURL(settings), "config-fallback"
}

const defaultRedisURL = "redis://localhost:6379/0"

func createRedisClient(logger log.Logger, redisURL string) (*redis.Client, error) {
	if redisURL == "" {
		logger.Info("No redisURL configured, attempting default", "defaultURL", defaultRedisURL)
		redisURL = defaultRedisURL
	}
	opt, err := redis.ParseURL(redisURL)
	if err != nil {
		return nil, fmt.Errorf("failed to parse redisURL: %w", err)
	}
	logger.Info("Using Redis connection", "addr", opt.Addr, "db", opt.DB)
	return redis.NewClient(opt), nil
}

// builtInMCPServerID is the proxy server ID used to register the embedded
// Grafana MCP server when useBuiltInMCP is enabled.
const builtInMCPServerID = "mcp-grafana"

type PluginSettings struct {
	MCPServers               []mcp.ServerConfig              `json:"mcpServers"`
	UseBuiltInMCP            bool                            `json:"useBuiltInMCP"`
	BuiltInMCPToolSelections map[string]bool                 `json:"builtInMCPToolSelections,omitempty"`
	TrustedMCPServers        map[string]bool                 `json:"trustedMCPServers,omitempty"`
	RiskOverrides            map[string]mcp.ToolRiskOverride `json:"riskOverrides,omitempty"`

	DefaultSystemPrompt string `json:"defaultSystemPrompt,omitempty"`

	// Skills holds admin-managed entries from the AppConfig Skills tab:
	// overrides of bundled skills and fully custom skills.
	Skills skills.Settings `json:"skills,omitempty"`

	MaxTotalTokens     int `json:"maxTotalTokens,omitempty"`
	RecentMessageCount int `json:"recentMessageCount,omitempty"`

	BuiltInMCPBaseURL string `json:"builtInMCPBaseURL,omitempty"`
	// UseLocalGrafanaURL routes backend-to-backend LLM and built-in MCP requests
	// to the Grafana process's loopback listener. It is intended for single-container
	// deployments where the public Grafana URL is not locally reachable.
	UseLocalGrafanaURL bool `json:"useLocalGrafanaURL,omitempty"`
	LocalGrafanaPort   int  `json:"localGrafanaPort,omitempty"`

	GraphitiScanInterval string `json:"graphitiScanInterval,omitempty"`
	ServiceGraphMaxNodes int    `json:"serviceGraphMaxNodes,omitempty"`
	ServiceGraphMaxEdges int    `json:"serviceGraphMaxEdges,omitempty"`

	// GraphitiAutoSaveSessionsEnabled opts in to feeding every completed
	// session into the knowledge graph. Auto-save is opt-in and off by
	// default: the Go zero value (setting absent) keeps it off for existing
	// installs that predate this setting, and admins must turn it on
	// explicitly with graphitiAutoSaveSessionsEnabled.
	GraphitiAutoSaveSessionsEnabled bool `json:"graphitiAutoSaveSessionsEnabled,omitempty"`
	// SessionTTLDays and GraphitiEpisodeTTLDays are retention windows in
	// days; 0 (unset) falls back to DefaultSessionTTLDays /
	// DefaultGraphitiEpisodeTTLDays.
	SessionTTLDays         int `json:"sessionTTLDays,omitempty"`
	GraphitiEpisodeTTLDays int `json:"graphitiEpisodeTTLDays,omitempty"`

	ApprovalPolicy          string `json:"approvalPolicy,omitempty"`
	MaxParallelToolCalls    int    `json:"maxParallelToolCalls,omitempty"`
	AgentEvalCaptureEnabled bool   `json:"agentEvalCaptureEnabled,omitempty"`

	// Context-window management knobs, mapped onto agent.ContextLimits. Zero
	// values resolve to the defaults inside the agent loop.
	KeepRecentToolResults                  int  `json:"keepRecentToolResults,omitempty"`
	MaxToolResponseTokens                  int  `json:"maxToolResponseTokens,omitempty"`
	AggressiveToolResponseTokens           int  `json:"aggressiveToolResponseTokens,omitempty"`
	MaxHighVolumeToolResponseTokens        int  `json:"maxHighVolumeToolResponseTokens,omitempty"`
	AggressiveHighVolumeToolResponseTokens int  `json:"aggressiveHighVolumeToolResponseTokens,omitempty"`
	ToolCallSummarizationDisabled          bool `json:"toolCallSummarizationDisabled,omitempty"`

	// ToolSearch configures on-demand tool discovery (search_tools). The zero
	// value is auto mode: discovery turns on when the tool definitions exceed
	// the token budget.
	ToolSearch agent.ToolSearchConfig `json:"toolSearch,omitempty"`

	// LLMRequestFields are admin-defined, templated body fields added to every
	// LLM request (for example the OpenAI user field for a gateway audit log).
	LLMRequestFields []LLMRequestField `json:"llmRequestFields,omitempty"`
}

const mcpServerHeaderPrefix = "mcpServerHeader."

// applySecureHeaders parses "mcpServerHeader.{serverID}.{headerName}" keys from
// secureJsonData and populates the corresponding ServerConfig.Headers.
// Server IDs must not contain dots (the UI auto-generates IDs like "mcp-1234567890").
func applySecureHeaders(servers []mcp.ServerConfig, secure map[string]string) {
	for key, value := range secure {
		if !strings.HasPrefix(key, mcpServerHeaderPrefix) {
			continue
		}
		rest := key[len(mcpServerHeaderPrefix):]
		dotIdx := strings.Index(rest, ".")
		if dotIdx < 0 {
			continue
		}
		serverID, headerName := rest[:dotIdx], rest[dotIdx+1:]
		if serverID == "" || headerName == "" {
			continue
		}
		for i := range servers {
			if servers[i].ID == serverID {
				if servers[i].Headers == nil {
					servers[i].Headers = make(map[string]string)
				}
				servers[i].Headers[headerName] = value
				break
			}
		}
	}
}

func applyAgentRuntimeSettings(settings *PluginSettings) {
	if settings.ApprovalPolicy == "" {
		settings.ApprovalPolicy = "approval-gated-writes"
	}
	if settings.MaxParallelToolCalls <= 0 {
		settings.MaxParallelToolCalls = 4
	}
	for i := range settings.MCPServers {
		if trusted, ok := settings.TrustedMCPServers[settings.MCPServers[i].ID]; ok {
			settings.MCPServers[i].Trusted = trusted
		}
		if len(settings.RiskOverrides) > 0 && len(settings.MCPServers[i].RiskOverrides) == 0 {
			settings.MCPServers[i].RiskOverrides = settings.RiskOverrides
		}
	}
}

// contextLimitsFromSettings maps the admin-configurable context-window
// settings onto agent.ContextLimits. Unset (zero) fields resolve to the
// historical defaults inside the agent loop.
func contextLimitsFromSettings(settings PluginSettings) agent.ContextLimits {
	return agent.ContextLimits{}
}

type Plugin struct {
	backend.CallResourceHandler
	logger       log.Logger
	mcpProxy     *mcp.Proxy
	agentLoop    *agent.AgentLoop
	scout        *Scout
	shareStore   ShareStoreInterface
	runStore     RunStoreInterface
	sessionStore SessionStoreInterface
	redisClient  *redis.Client
	usingRedis   bool
	// agentRateLimiter throttles expensive LLM agent runs and knowledge-graph
	// writes; toolCallRateLimiter throttles direct MCP tool invocations.
	agentRateLimiter    RateLimiter
	toolCallRateLimiter RateLimiter
	approvalBroker      ApprovalBroker
	approvalGrants      ApprovalGrantStore
	useBuiltInMCP       bool
	promptRegistry      *PromptRegistry
	skillRegistry       *skills.Registry
	llmFields           *llmRequestFields
	settings            PluginSettings
	settingsMu          sync.RWMutex
	ctx                 context.Context
	cancel              context.CancelFunc
	runCancelsMu        sync.Mutex
	runCancels          map[string]context.CancelFunc
	// workflowRuns counts in-flight workflow session runs. Dispose does not
	// cancel them: a settings save builds a fresh instance, and an
	// investigation must finish its write. Teardown waits for the last run.
	workflowRuns *workflowRunTracker
	// workflowTopLevel counts this instance's in-flight top-level workflow
	// runs per workflow name, so the active-sessions gauge includes them.
	workflowTopLevelMu sync.Mutex
	workflowTopLevel   map[string]int
	// orgIdentity holds the per-org Grafana URL and SA token captured lazily
	// from inbound requests; the workflow runner reads it (see org_identity.go).
	orgIdentity *OrgIdentityStore
	// workflows owns the per-entry schedulers; nil when none are running.
	workflows *WorkflowManager
	// appliedWorkflows is the per-org name set of the last applied settings
	// load; it lets the next load detect a removed entry (see
	// revokeRemovedWorkflowShares). Guarded by settingsMu.
	appliedWorkflows map[int64]map[string]bool
	// workflowStatus feeds GET /api/workflows with per-instance runtime state.
	workflowStatus *WorkflowStatusStore
	// oauthManager drives per-user OAuth for external MCP servers; it also
	// implements mcp.PerUserTokenProvider for the proxy.
	oauthManager *oauth.Manager
	// dynamicServerStore persists MCP servers provisioned at runtime from the
	// AppConfig UI so they survive restarts.
	dynamicServerStore oauth.DynamicServerStore
	// oauthHTTPClient is the SDK-built HTTP client used for OAuth discovery,
	// dynamic client registration, and token exchange.
	oauthHTTPClient *http.Client
	// dsCache memoises the per-org datasource UID snapshot injected into the
	// system prompt. See datasource_snapshot.go.
	dsCache   map[string]dsCacheEntry
	dsCacheMu sync.Mutex
	// msCache memoises the per-org metric-namespace snapshot injected into the
	// system prompt for alert investigations. See metric_namespace_snapshot.go.
	msCache    map[string]dsCacheEntry
	msCacheMu  sync.Mutex
	msInFlight map[string]bool
	// arCache memoises per-org alert-rule snapshots (see alert_rule_snapshot.go);
	// includes short-TTL negative entries for alerts that matched no rule.
	arCache   map[string]dsCacheEntry
	arCacheMu sync.Mutex
	// topoCache memoises per-org service-topology snapshots
	// (see topology_snapshot.go).
	topoCache   map[string]dsCacheEntry
	topoCacheMu sync.Mutex
}

func NewPlugin(ctx context.Context, settings backend.AppInstanceSettings) (instancemgmt.Instance, error) {
	logger := log.DefaultLogger

	var pluginSettings PluginSettings
	if err := json.Unmarshal(settings.JSONData, &pluginSettings); err != nil {
		logger.Error("Failed to parse plugin settings, using empty config", "error", err)
		pluginSettings = PluginSettings{
			MCPServers: []mcp.ServerConfig{},
		}
	}

	applySecureHeaders(pluginSettings.MCPServers, settings.DecryptedSecureJSONData)
	applyAgentRuntimeSettings(&pluginSettings)

	llmFields := newLLMRequestFields(pluginSettings.LLMRequestFields, settings.DecryptedSecureJSONData[llmRequestFieldsSaltKey])
	if err := llmFields.Err(); err != nil {
		logger.Error("Invalid llmRequestFields configuration; agent runs will fail until fixed", "error", err)
	}

	if pluginSettings.MaxTotalTokens <= 0 {
		pluginSettings.MaxTotalTokens = agent.DefaultMaxTotalTokens
	}
	if pluginSettings.RecentMessageCount <= 0 {
		pluginSettings.RecentMessageCount = 10
	}
	if pluginSettings.BuiltInMCPBaseURL != "" {
		if _, err := url.ParseRequestURI(pluginSettings.BuiltInMCPBaseURL); err != nil {
			logger.Error("builtInMCPBaseURL is not a valid URL, falling back to default",
				"configured", pluginSettings.BuiltInMCPBaseURL,
				"error", err,
				"fallback", "http://localhost:3000",
			)
			pluginSettings.BuiltInMCPBaseURL = ""
		}
	}
	if pluginSettings.UseLocalGrafanaURL && pluginSettings.LocalGrafanaPort != 0 &&
		(pluginSettings.LocalGrafanaPort < 1 || pluginSettings.LocalGrafanaPort > 65535) {
		logger.Error("localGrafanaPort is outside the valid range, using default",
			"configured", pluginSettings.LocalGrafanaPort,
			"fallback", defaultLocalGrafanaPort,
		)
		pluginSettings.LocalGrafanaPort = 0
	}
	promptRegistry, err := NewPromptRegistry(pluginSettings)
	if err != nil {
		logger.Error("Failed to initialize prompt registry, using defaults", "error", err)
		promptRegistry, _ = NewPromptRegistry(PluginSettings{})
	}

	skillRegistry := skills.NewRegistry(pluginSettings.Skills, logger)

	// Use a standalone context instead of the SDK-provided ctx.
	// The SDK ctx is scoped to the factory call and gets cancelled
	// after NewPlugin returns, which would cancel all child contexts.
	pluginCtx, cancel := context.WithCancel(context.Background())

	mcpProxy := mcp.NewProxy(pluginCtx, logger)
	if err := mcpProxy.UpdateConfig(pluginSettings.MCPServers); err != nil {
		cancel()
		return nil, fmt.Errorf("failed to configure MCP servers: %w", err)
	}

	mcpProxy.StartHealthMonitoring(MCPHealthMonitoringInterval)

	var shareStore ShareStoreInterface
	var redisClient *redis.Client
	var agentRateLimiter, toolCallRateLimiter RateLimiter
	usingRedis := false

	redisClient, redisErr := createRedisClient(logger, settings.DecryptedSecureJSONData["redisURL"])
	if redisErr == nil {
		pingCtx, pingCancel := context.WithTimeout(pluginCtx, RedisConnectionTimeout)
		pingErr := redisClient.Ping(pingCtx).Err()
		pingCancel()
		if pingErr == nil {
			rateLimiter := NewRedisRateLimiter(pluginCtx, redisClient, logger)
			shareStore = NewRedisShareStore(pluginCtx, redisClient, logger, rateLimiter)
			agentRateLimiter = NewScopedRedisRateLimiter(pluginCtx, redisClient, logger,
				"ratelimit:agent", AgentRunRateLimitPerHour, AgentRateLimitWindow)
			toolCallRateLimiter = NewScopedRedisRateLimiter(pluginCtx, redisClient, logger,
				"ratelimit:toolcall", AgentToolCallRateLimitPerHour, AgentRateLimitWindow)
			usingRedis = true
			logger.Info("Using Redis for session sharing")
		} else {
			logger.Warn("Redis connection test failed, falling back to in-memory storage", "error", pingErr.Error())
			redisClient.Close()
			redisClient = nil
		}
	} else {
		logger.Warn("Failed to create Redis client, falling back to in-memory storage", "error", redisErr.Error())
	}

	sessionTTL := resolveTTLDays(pluginSettings.SessionTTLDays, DefaultSessionTTLDays)

	var runStore RunStoreInterface
	var sessionStore SessionStoreInterface
	if !usingRedis {
		rateLimiter := NewInMemoryRateLimiter(logger)
		shareStore = NewShareStore(logger, rateLimiter)
		agentRateLimiter = NewScopedInMemoryRateLimiter(logger, AgentRunRateLimitPerHour, AgentRateLimitWindow)
		toolCallRateLimiter = NewScopedInMemoryRateLimiter(logger, AgentToolCallRateLimitPerHour, AgentRateLimitWindow)
		runStore = NewRunStore(logger)
		sessionStore = NewSessionStore(logger, sessionTTL)
		logger.Info("Using in-memory storage (not suitable for multi-replica deployments)")
	} else {
		runStore = NewRedisRunStore(pluginCtx, redisClient, logger)
		sessionStore = NewRedisSessionStore(pluginCtx, redisClient, logger, sessionTTL)
	}

	oauthHTTPClient, err := httpclient.New(httpclient.Options{
		Timeouts: &httpclient.TimeoutOptions{
			Timeout:     30 * time.Second,
			DialTimeout: 10 * time.Second,
		},
	})
	if err != nil {
		cancel()
		return nil, fmt.Errorf("failed to create SDK HTTP client for OAuth: %w", err)
	}

	var tokenStore oauth.UserTokenStore
	var stateStore oauth.StateStore
	var dynamicServerStore oauth.DynamicServerStore
	if usingRedis && redisClient != nil {
		tokenStore = oauth.NewRedisUserTokenStore(redisClient, logger)
		stateStore = oauth.NewRedisStateStore(redisClient, logger)
		dynamicServerStore = oauth.NewRedisDynamicServerStore(redisClient, logger)
	} else {
		tokenStore = oauth.NewInMemoryUserTokenStore()
		stateStore = oauth.NewInMemoryStateStore()
		dynamicServerStore = oauth.NewInMemoryDynamicServerStore()
	}
	oauthManager := oauth.NewManager(tokenStore, stateStore, oauthHTTPClient, logger, pluginSettings.MCPServers)
	mcpProxy.SetPerUserTokenProvider(oauthManager)

	// Restore dynamic (UI-added) MCP servers so they're attached before the
	// first requests come in.
	if dynamicRecords, err := dynamicServerStore.List(pluginCtx); err != nil {
		logger.Warn("list dynamic MCP servers", "err", err)
	} else {
		for _, rec := range dynamicRecords {
			if rec.Config.OAuth != nil {
				oauthManager.RegisterConfig(rec.Config.ID, rec.Config.OAuth)
			}
			if err := mcpProxy.EnsureServer(rec.Config); err != nil {
				logger.Warn("restore dynamic MCP server", "id", rec.Config.ID, "err", err)
			}
		}
	}

	var approvalBroker ApprovalBroker
	var approvalGrants ApprovalGrantStore
	if usingRedis && redisClient != nil {
		approvalBroker = NewRedisApprovalBroker(pluginCtx, redisClient, logger)
		approvalGrants = NewRedisApprovalGrantStore(pluginCtx, redisClient, logger)
		logger.Info("Using Redis for distributed approval coordination")
	} else {
		approvalBroker = NewInMemoryApprovalBroker()
		approvalGrants = NewInMemoryApprovalGrantStore()
		logger.Warn("Using in-memory approval coordination; approval routing is unsafe with multiple Grafana replicas. Configure Redis for production.")
	}

	llmHTTPClient, err := httpclient.New(httpclient.Options{
		Timeouts: &httpclient.TimeoutOptions{
			Timeout:     600 * time.Second,
			DialTimeout: 10 * time.Second,
		},
	})
	if err != nil {
		cancel()
		return nil, fmt.Errorf("failed to create SDK HTTP client for LLM: %w", err)
	}
	llmClient := agent.NewLLMClient(logger, llmHTTPClient)
	agentLoop := agent.NewAgentLoop(llmClient, mcpProxy, logger)

	// scout is always constructed — even when discovery auto-scan is off —
	// because handleAgentRun lazily feeds it orgID/GrafanaURL on every chat
	// request (see p.scout.SetOrgID below), and RunRetention needs that same
	// org binding to prune episodes independent of the discovery loop.
	scanInterval, scanEnabled := parseScanInterval(pluginSettings.GraphitiScanInterval)
	scout := NewScout(pluginCtx, agentLoop, mcpProxy, logger, scanInterval, pluginSettings, llmFields)
	if scanEnabled {
		go scout.Start()
		logger.Info("Scout started", "interval", pluginSettings.GraphitiScanInterval)
	} else {
		logger.Info("Scout auto-scan disabled (interval=off)")
	}
	go scout.StartRetention()

	p := &Plugin{
		logger:       logger,
		mcpProxy:     mcpProxy,
		agentLoop:    agentLoop,
		scout:        scout,
		shareStore:   shareStore,
		runStore:     runStore,
		sessionStore: sessionStore,
		redisClient:  redisClient,
		usingRedis:   usingRedis,

		agentRateLimiter:    agentRateLimiter,
		toolCallRateLimiter: toolCallRateLimiter,
		approvalBroker:      approvalBroker,
		approvalGrants:      approvalGrants,
		useBuiltInMCP:       pluginSettings.UseBuiltInMCP,
		promptRegistry:      promptRegistry,
		skillRegistry:       skillRegistry,
		llmFields:           llmFields,
		settings:            pluginSettings,
		ctx:                 pluginCtx,
		cancel:              cancel,
		runCancels:          make(map[string]context.CancelFunc),
		workflowRuns:        &workflowRunTracker{},
		workflowTopLevel:    make(map[string]int),

		oauthManager:       oauthManager,
		dynamicServerStore: dynamicServerStore,
		oauthHTTPClient:    oauthHTTPClient,
		orgIdentity:        NewOrgIdentityStore(),
		workflowStatus:     NewWorkflowStatusStore(),
	}
	// Every org's identity is persisted and read back through Redis under its
	// own key; without Redis the store stays in memory only.
	p.orgIdentity.attachRedis(redisClient, pluginCtx, logger)

	if !usingRedis {
		go func() {
			ticker := time.NewTicker(ShareCleanupInterval)
			defer ticker.Stop()
			for {
				select {
				case <-ticker.C:
					shareStore.CleanupExpired()
					sessionStore.CleanupOld()
				case <-pluginCtx.Done():
					return
				}
			}
		}()
	}

	go func() {
		ticker := time.NewTicker(RunCleanupInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ticker.C:
				runStore.CleanupOld()
			case <-pluginCtx.Done():
				return
			}
		}
	}()

	mux := http.NewServeMux()
	p.registerRoutes(mux)
	p.CallResourceHandler = httpadapter.New(mux)

	// Workflows live in the per-org Redis store, not in app settings: the
	// scheduler set converges from the store on every instance and every
	// 30 seconds. A legacy jsonData.workflows value is ignored completely;
	// it is reported once so an operator knows where the entries moved.
	if count, present := legacyWorkflowEntryCount(settings.JSONData); present {
		logger.Warn("Ignoring jsonData.workflows: workflow entries are stored per org now; move them to the Workflows config tab",
			"entries", count)
	}
	p.workflows = newWorkflowManager(p, pluginCtx)
	// Initial convergence, and revoke the shares of any entry removed while
	// this instance was down. An unreadable store changes nothing, and an org
	// whose list failed to read keeps its shares and schedulers.
	if discovered, unreadable, ok := p.reconcileWorkflows(pluginCtx); ok {
		p.revokeRemovedWorkflowShares(discovered, unreadable)
	}
	go p.workflowReconcileLoop(pluginCtx)

	logger.Info("Plugin initialized",
		"pluginId", PluginID,
		"mcpServers", mcpProxy.GetServerCount())

	return p, nil
}

func (p *Plugin) Dispose() {
	// Stop the scout and the workflow schedulers first: no new tick may start
	// a session once the instance is shutting down.
	if p.scout != nil {
		p.scout.Stop()
	}
	if p.workflows != nil {
		p.workflows.Stop()
	}

	// Interactive runs keep the historical cancel-on-Dispose behavior.
	// Workflow session runs are deliberately absent from this registry: a
	// settings save disposes this instance, and an in-flight investigation
	// must survive it and land its run record.
	p.runCancelsMu.Lock()
	for _, cancel := range p.runCancels {
		cancel()
	}
	p.runCancels = nil
	p.runCancelsMu.Unlock()

	teardown := sync.OnceFunc(func() {
		if p.approvalBroker != nil {
			p.approvalBroker.Close()
		}
		if p.approvalGrants != nil {
			p.approvalGrants.Close()
		}

		// Close proxy and Redis before cancelling context so that
		// graceful shutdown I/O can still use the plugin context.
		p.mcpProxy.StopHealthMonitoring()
		p.mcpProxy.Close()
		if p.redisClient != nil {
			if err := p.redisClient.Close(); err != nil {
				p.logger.Warn("Failed to close Redis client", "error", err)
			}
		}

		if p.cancel != nil {
			p.cancel()
		}
		p.logger.Info("Plugin disposed")
	})

	// A surviving workflow run still needs this instance's Redis client, MCP
	// proxy and plugin context, so teardown waits for the last one. Each run
	// carries its own deadline, so the wait is bounded.
	if p.workflowRuns != nil && !p.workflowRuns.dispose(teardown) {
		p.logger.Info("Plugin disposed with in-flight workflow sessions; resources close when they finish")
		return
	}
	teardown()
}

func (p *Plugin) CheckHealth(ctx context.Context, req *backend.CheckHealthRequest) (*backend.CheckHealthResult, error) {
	p.logger.Info("CheckHealth called")

	serverCount := p.mcpProxy.GetServerCount()
	status := backend.HealthStatusOk
	message := fmt.Sprintf("Plugin is healthy (MCP servers: %d)", serverCount)

	if p.usingRedis && p.redisClient != nil {
		healthCtx, cancel := context.WithTimeout(ctx, HealthCheckTimeout)
		defer cancel()
		if err := p.redisClient.Ping(healthCtx).Err(); err != nil {
			message = fmt.Sprintf("Plugin is healthy but Redis connection failed (MCP servers: %d). Session sharing may not work across replicas.", serverCount)
			p.logger.Warn("Redis health check failed", "error", err)
		} else {
			message = fmt.Sprintf("Plugin is healthy (MCP servers: %d, Redis: connected)", serverCount)
		}
	} else if !p.usingRedis {
		message = fmt.Sprintf("Plugin is healthy but using in-memory storage (MCP servers: %d). Session sharing will not work across multiple Grafana replicas. Configure Redis for production.", serverCount)
	}

	return &backend.CheckHealthResult{
		Status:  status,
		Message: message,
	}, nil
}

func (p *Plugin) registerRoutes(mux *http.ServeMux) {
	mux.HandleFunc("/health", p.handleHealth)
	mux.HandleFunc("/openapi.json", p.handleOpenAPISpec)
	// NOTE: the raw JSON-RPC "/mcp" route was removed. It bypassed role checks,
	// per-user tool selection, Graphiti org scoping and the approval gate, so any
	// authenticated user could invoke any MCP tool. Use /api/mcp/call-tool instead.
	mux.HandleFunc("/api/mcp/tools", p.handleMCPTools)
	mux.HandleFunc("/api/mcp/call-tool", p.handleMCPCallTool)
	mux.HandleFunc("/api/mcp/servers", p.handleMCPServers)
	mux.HandleFunc("/api/agent/run", p.handleAgentRun)
	mux.HandleFunc("/api/agent/runs/", p.handleAgentRuns)
	mux.HandleFunc("/api/agent/evals", p.handleAgentEvals)
	mux.HandleFunc("/api/agent/evals/run", p.handleAgentEvalRun)
	mux.HandleFunc("/api/agent/topology", p.handleAgentTopology)
	mux.HandleFunc("/api/prompt-defaults", p.handlePromptDefaults)
	mux.HandleFunc("/api/skills", p.handleSkills)
	mux.HandleFunc("/api/workflows", p.handleWorkflows)
	mux.HandleFunc("/api/workflows/", p.handleWorkflowRuns)
	mux.HandleFunc("/api/graphiti/discover", p.handleGraphitiDiscover)
	mux.HandleFunc("/api/graphiti/status", p.handleGraphitiStatus)
	mux.HandleFunc("/api/graphiti/ingest-session", p.handleGraphitiIngestSession)

	// Session CRUD (new) — registered before share routes for specificity
	mux.HandleFunc("/api/sessions/current", p.handleSessionCurrent)
	mux.HandleFunc("/api/sessions/share", p.handleCreateShare)
	mux.HandleFunc("/api/sessions/shared/", p.handleGetSharedSession)
	mux.HandleFunc("/api/sessions/share/", p.handleDeleteShare)
	mux.HandleFunc("/api/sessions/", p.handleSessionRouter)
	mux.HandleFunc("/api/sessions", p.handleSessionsRoot)

	// Per-user OAuth for external MCP servers + admin provisioning.
	p.oauthManager.RegisterRoutes(mux, getUserID)
	p.registerProvisionerRoutes(mux)

	mux.HandleFunc("/", p.handleDefault)
}

// ensureBuiltInMCPRegistered registers the built-in Grafana MCP client with the
// proxy when useBuiltInMCP is enabled. It removes the client when no SA token
// is available so the proxy doesn't keep a dead client around.
func (p *Plugin) ensureBuiltInMCPRegistered(saToken, grafanaURL string) error {
	if !p.useBuiltInMCP {
		return nil
	}
	if saToken == "" {
		p.logger.Warn("Built-in MCP requires a service account token; skipping built-in MCP server registration")
		p.mcpProxy.RemoveServer(builtInMCPServerID)
		return nil
	}
	return p.mcpProxy.EnsureServer(mcp.ServerConfig{
		ID:      builtInMCPServerID,
		Name:    "Grafana Built-in MCP",
		URL:     grafanaURL + "/api/plugins/grafana-llm-app/resources/mcp/grafana",
		Type:    "streamable-http",
		Enabled: true,
		Trusted: true,
		Headers: map[string]string{"Authorization": "Bearer " + saToken},
	})
}

// builtInSelectionServer returns a synthetic ServerConfig representing the
// built-in MCP, used to apply the user's per-tool selections at filter time.
// Returns nil when useBuiltInMCP is disabled.
func (p *Plugin) builtInSelectionServer() *mcp.ServerConfig {
	if !p.useBuiltInMCP {
		return nil
	}
	return &mcp.ServerConfig{
		ID:             builtInMCPServerID,
		Enabled:        true,
		Trusted:        true,
		ToolSelections: p.settings.BuiltInMCPToolSelections,
		RiskOverrides:  p.settings.RiskOverrides,
	}
}

// settingsForFilter snapshots the server configs (user-defined + built-in
// selection overlay) used by mcp.FilterToolsBySelection / mcp.IsToolEnabled.
func (p *Plugin) settingsForFilter() []mcp.ServerConfig {
	p.settingsMu.RLock()
	servers := append([]mcp.ServerConfig(nil), p.settings.MCPServers...)
	p.settingsMu.RUnlock()
	if b := p.builtInSelectionServer(); b != nil {
		servers = append(servers, *b)
	}
	return servers
}

// ensureBuiltInForListing registers the built-in MCP on demand (if needed) and
// runs an immediate health check so /api/mcp/servers returns fresh tools
// without waiting for the next periodic tick.
func (p *Plugin) ensureBuiltInForListing(r *http.Request) {
	if !p.useBuiltInMCP {
		return
	}
	cfg := backend.GrafanaConfigFromContext(r.Context())
	if cfg == nil {
		return
	}
	saToken, err := cfg.PluginAppClientSecret()
	if err != nil {
		return
	}
	grafanaURL, _ := resolveGrafanaURL(p.settings, cfg)
	if err := p.ensureBuiltInMCPRegistered(saToken, grafanaURL); err != nil {
		p.logger.Warn("Failed to register built-in MCP for listing", "error", err)
		return
	}
	p.mcpProxy.GetHealthMonitor().CheckServerNow(builtInMCPServerID)
}

func getUserRole(r *http.Request) string {
	pluginContext := httpadapter.PluginConfigFromContext(r.Context())
	if pluginContext.User != nil {
		role := string(pluginContext.User.Role)
		if role != "" {
			return role
		}
	}

	// Do not fall back to X-Grafana-*-Role headers: they are client-controllable
	// and trusting them lets a caller self-assign "Admin". Default to the least
	// privileged role when Grafana did not populate the user context.
	return "Viewer"
}

func (p *Plugin) handleHealth(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)

	response := map[string]interface{}{
		"status":     "ok",
		"message":    "MCP Proxy is running",
		"mcpServers": p.mcpProxy.GetServerCount(),
	}

	json.NewEncoder(w).Encode(response)
}

func (p *Plugin) handleOpenAPISpec(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "public, max-age=3600")

	specBytes := openapi.GetSpecBytes()
	w.Write(specBytes)
}

func (p *Plugin) handleMCPTools(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	userRole := getUserRole(r)
	p.logger.Debug("MCP tools request", "method", r.Method, "role", userRole)

	p.ensureBuiltInForListing(r)

	tools, err := p.mcpProxy.ListToolsWithContext(mcp.WithUserID(r.Context(), getUserID(r)))
	if err != nil {
		p.logger.Error("Failed to list tools", "error", mcp.RedactError(err))
		http.Error(w, "Failed to list tools", http.StatusInternalServerError)
		return
	}

	filteredTools := rbac.FilterToolsByRole(tools, userRole)
	filteredTools = mcp.FilterToolsBySelection(filteredTools, p.settingsForFilter())

	p.logger.Debug("Tools filtered", "role", userRole, "totalTools", len(tools), "filteredTools", len(filteredTools))

	w.Header().Set("Content-Type", "application/json")

	response := map[string]interface{}{
		"tools": filteredTools,
	}

	json.NewEncoder(w).Encode(response)
}

func (p *Plugin) handleMCPCallTool(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	userRole := getUserRole(r)
	userID := getUserID(r)

	if p.toolCallRateLimiter != nil && !p.toolCallRateLimiter.CheckLimit(userID) {
		p.logger.Warn("Tool call rate limit exceeded", "userID", userID)
		http.Error(w, "Rate limit exceeded, please try again later", http.StatusTooManyRequests)
		return
	}

	var req struct {
		Name       string                 `json:"name"`
		Arguments  map[string]interface{} `json:"arguments"`
		OrgName    string                 `json:"orgName"`
		ScopeOrgId string                 `json:"scopeOrgId"`
	}

	if err := decodeJSONBody(w, r, &req, maxRequestBodyBytes); err != nil {
		p.logger.Warn("Invalid MCP call-tool request body", "error", err)
		return
	}

	p.logger.Debug("MCP call tool request", "tool", req.Name, "role", userRole)

	tool, found := p.mcpProxy.FindToolByName(req.Name)
	if !found {
		// Tool cache may be empty if ListTools hasn't been called yet; populate it.
		if _, err := p.mcpProxy.ListTools(); err == nil {
			tool, found = p.mcpProxy.FindToolByName(req.Name)
		}
		if !found {
			http.Error(w, fmt.Sprintf("Unknown tool: %s", req.Name), http.StatusNotFound)
			return
		}
	}
	if !rbac.CanAccessTool(userRole, tool) {
		p.logger.Warn("Access denied to tool", "tool", req.Name, "role", userRole)
		http.Error(w, fmt.Sprintf("Access denied: %s role cannot access tool %s", userRole, req.Name), http.StatusForbidden)
		return
	}

	if !mcp.IsToolEnabled(req.Name, p.settingsForFilter()) {
		p.logger.Warn("Tool disabled by user selection", "tool", req.Name)
		http.Error(w, "Tool is not enabled", http.StatusForbidden)
		return
	}

	// Server-populated plugin context only: the client-controllable
	// X-Grafana-Org-Id header would let a caller scope tool calls (incl.
	// Graphiti group_id) to another org.
	orgID := strconv.FormatInt(getOrgID(r), 10)
	mcp.EnsureScopedGraphitiArgs(tool, req.Arguments, orgID)

	p.logger.Debug("Tool call context", "orgID", orgID, "orgName", req.OrgName, "scopeOrgId", req.ScopeOrgId, "tool", req.Name)

	callCtx := mcp.WithUserID(r.Context(), getUserID(r))
	result, err := p.mcpProxy.CallToolWithContext(callCtx, req.Name, req.Arguments, orgID, req.OrgName, req.ScopeOrgId)
	if err != nil {
		p.logger.Error("Failed to call tool", "error", mcp.RedactError(err))
		http.Error(w, "Failed to call tool", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(result)
}

func (p *Plugin) handleMCPServers(w http.ResponseWriter, r *http.Request) {
	p.logger.Debug("MCP servers status request", "method", r.Method)

	p.ensureBuiltInForListing(r)

	healthMonitor := p.mcpProxy.GetHealthMonitor()
	serversHealth := healthMonitor.GetAllHealth()
	systemHealth := healthMonitor.GetSystemHealth()

	w.Header().Set("Content-Type", "application/json")

	response := map[string]interface{}{
		"servers":      serversHealth,
		"systemHealth": systemHealth,
		"oauth":        p.oauthStatusForUser(r),
	}

	json.NewEncoder(w).Encode(response)
}

// oauthStatusForUser returns serverID → {configured, connected, expiresAt}
// for every MCP server with an OAuth block, telling the frontend whether the
// current user still needs to click Connect.
func (p *Plugin) oauthStatusForUser(r *http.Request) map[string]oauth.StatusResponse {
	out := map[string]oauth.StatusResponse{}
	if p.oauthManager == nil {
		return out
	}
	userID := getUserID(r)
	for _, id := range p.oauthManager.ServerIDs() {
		status := oauth.StatusResponse{Configured: true}
		if userID != 0 {
			if tok, ok, err := p.oauthManager.Tokens().Get(r.Context(), id, userID); err == nil && ok {
				status.Connected = !tok.Expired() || tok.RefreshToken != ""
				status.ExpiresAt = tok.ExpiresAt
			}
		}
		out[id] = status
	}
	return out
}

func (p *Plugin) handleAgentRun(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	// API callers send no traceparent, so the run would start as a local-root
	// trace that Grafana's head sampler drops (UI runs ride a sampled Faro
	// parent instead). ensureSampledTraceContext mints a sampled remote root
	// for those runs so every agent_run span exports.
	ctx, span := tracing.DefaultTracer().Start(ensureSampledTraceContext(r.Context()), "agent_run")
	defer span.End()
	r = r.WithContext(ctx)

	userRole := getUserRole(r)
	userID := getUserID(r)
	userLogin := getUserLogin(r)
	orgID := strconv.FormatInt(getOrgID(r), 10)

	if p.agentRateLimiter != nil && !p.agentRateLimiter.CheckLimit(userID) {
		p.logger.Warn("Agent run rate limit exceeded", "userID", userID, "login", userLogin)
		http.Error(w, "Rate limit exceeded, please try again later", http.StatusTooManyRequests)
		return
	}

	var req agent.RunRequest
	if err := decodeJSONBody(w, r, &req, maxRequestBodyBytes); err != nil {
		p.logger.Warn("Invalid agent run request body", "error", err)
		return
	}

	if req.OrgName == "" {
		req.OrgName = "Org" + orgID
	}

	if req.Message == "" {
		http.Error(w, "'message' is required", http.StatusBadRequest)
		return
	}

	requestedModel, ok := parseAgentModelParam(r)
	if !ok {
		http.Error(w, "Invalid model; supported values are 'base' and 'large'", http.StatusBadRequest)
		return
	}

	reasoningEffort, ok := parseReasoningEffort(req.ReasoningEffort)
	if !ok {
		http.Error(w, "Invalid reasoningEffort; supported values are 'low', 'medium' and 'high'", http.StatusBadRequest)
		return
	}
	req.ReasoningEffort = reasoningEffort

	if err := p.llmFields.Err(); err != nil {
		p.logger.Error("Agent run rejected", "error", err)
		http.Error(w, "LLM request fields are misconfigured", http.StatusInternalServerError)
		return
	}

	cfg := backend.GrafanaConfigFromContext(r.Context())
	if cfg == nil {
		p.logger.Error("Grafana configuration not available in request context")
		http.Error(w, "Grafana configuration not available", http.StatusInternalServerError)
		return
	}
	saToken, err := cfg.PluginAppClientSecret()
	if err != nil {
		p.logger.Warn("Service account token not available; built-in MCP and SA-authenticated LLM calls will not work", "error", err)
		saToken = ""
	}

	grafanaURL, urlSource := resolveGrafanaURL(p.settings, cfg)
	p.logger.Debug("Resolved Grafana URL for LLM/MCP calls", "url", mcp.RedactURL(grafanaURL), "source", urlSource)

	if err := p.ensureBuiltInMCPRegistered(saToken, grafanaURL); err != nil {
		p.logger.Error("Failed to register built-in MCP server", "error", err)
		http.Error(w, "Failed to initialize MCP server", http.StatusInternalServerError)
		return
	}

	runID, err := generateShareID()
	if err != nil {
		p.logger.Error("Failed to generate run ID", "error", err)
		http.Error(w, "Failed to generate run ID", http.StatusInternalServerError)
		return
	}

	numericOrgID := getOrgID(r)
	if p.scout != nil {
		p.scout.SetOrgID(numericOrgID)
		p.scout.SetGrafanaConfig(grafanaURL, saToken)
	}
	p.seedOrgIdentity(numericOrgID, grafanaURL, saToken)

	toolCtx := BuildToolContext(req.OrgName, userRole)
	toolCtx.ConversationType = req.Type
	toolCtx.Message = req.Message
	toolCtx.AlertName = strings.TrimSpace(req.AlertName)
	toolCtx.IsAlertInvestigation = isAlertInvestigation(req.Type, req.Message)
	toolCtx.DatasourceSnapshot = p.datasourceSnapshot(r.Context(), orgID, req.OrgName, req.ScopeOrgID)

	activation, err := skills.Resolve(p.skillRegistry, req.Message, req.Skills, req.Type)
	if err != nil {
		p.logger.Warn("Invalid skill selection", "error", err, "type", req.Type)
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	activeSkillNames := skills.ActiveNames(activation)
	toolCtx.ActiveSkills = activation.Skills
	toolCtx.SkillsCatalog = p.skillRegistry.Catalog(activeSkillNames...)
	toolCtx.UserPromptSkill = activation.UserPromptSkill
	if toolCtx.IsAlertInvestigation {
		// Prefetch the alert rule synchronously (small fail-open budget): the
		// block carries the rule's exact expressions, metrics, and matchers,
		// letting the agent skip rule discovery and metric listing entirely.
		alertName := toolCtx.AlertName
		if alertName == "" {
			alertName = extractAlertNameForSnapshot(req.Message)
		}
		if alertName != "" {
			toolCtx.AlertRuleSnapshot, toolCtx.AlertRuleLookupMissed = p.alertRuleSnapshot(r.Context(), alertName, orgID, req.OrgName, req.ScopeOrgID)
			if toolCtx.AlertRuleLookupMissed {
				toolCtx.AlertRuleLookupName = alertName
			}
		}
	}
	if toolCtx.AlertRuleSnapshot == "" && skills.HasActive(activation, skills.TypeSkillNames["investigation"]) {
		// Only fetched for alert investigations: the underlying fetch is a
		// (cached, backgrounded) scan of each Prometheus datasource's metric
		// catalog, not worth the overhead for plain chat. Skipped when the
		// alert-rule snapshot already provides exact metrics.
		toolCtx.MetricNamespaceSnapshot = p.metricNamespaceSnapshot(r.Context(), orgID, req.OrgName, req.ScopeOrgID)
	}
	if toolCtx.IsAlertInvestigation {
		// Prefetch the service topology (fail-open, cached per org): scoped
		// to the alert's service when the rule names one. RCA accuracy work
		// (arXiv 2601.22208) shows models derive propagation paths poorly
		// without a dependency map, and raw trace exploration distracts.
		toolCtx.ServiceTopology = p.topologySnapshot(r.Context(), toolCtx.AlertRuleSnapshot, orgID, req.OrgName, req.ScopeOrgID)
	}

	systemPrompt, err := p.promptRegistry.BuildSystemPrompt(toolCtx)
	if err != nil {
		p.logger.Error("Failed to build system prompt", "error", err)
		http.Error(w, "Failed to build system prompt", http.StatusInternalServerError)
		return
	}

	if p.isGraphitiAvailable() {
		systemPrompt += graphitiKnowledgePrompt(orgGroupID(numericOrgID))
	}

	userPrompt, err := p.promptRegistry.BuildUserPrompt(req.Type, req.Message, toolCtx)
	if err != nil {
		p.logger.Error("Failed to build user prompt", "error", err, "type", req.Type)
		http.Error(w, "Failed to build user prompt", http.StatusBadRequest)
		return
	}

	var messages []agent.Message
	var sessionID string
	runModel := requestedModel
	modelSource := "auto"
	if requestedModel != "" {
		modelSource = "request"
	}

	if req.SessionID != "" {
		session, err := p.sessionStore.GetSession(req.SessionID, userID, numericOrgID)
		if err != nil {
			http.Error(w, "Session not found", http.StatusNotFound)
			return
		}
		sessionID = req.SessionID
		if session.Model != "" {
			if requestedModel != "" && requestedModel != session.Model {
				http.Error(w, "Session model cannot be changed", http.StatusBadRequest)
				return
			}
			runModel = session.Model
			modelSource = "session"
		} else if requestedModel != "" {
			if err := persistSessionModel(p.sessionStore, sessionID, userID, numericOrgID, requestedModel); err != nil {
				p.logger.Error("Failed to persist session model", "error", err, "sessionId", sessionID)
				http.Error(w, "Failed to persist session model", http.StatusInternalServerError)
				return
			}
		}

		for _, msg := range session.Messages {
			messages = append(messages, agent.Message{
				Role:    msg.Role,
				Content: msg.Content,
			})
		}

		messages = append(messages, agent.Message{
			Role:    "user",
			Content: userPrompt,
		})

		if err := p.sessionStore.AppendMessages(sessionID, userID, numericOrgID, []SessionMessage{{
			Role:    "user",
			Content: userPrompt,
		}}); err != nil {
			p.logger.Warn("Failed to append user message", "error", err)
		}
	} else {
		messages = []agent.Message{{
			Role:    "user",
			Content: userPrompt,
		}}

		sessionTitle := generateSessionTitleFromType(req.Type, req.Message, req.AlertName)

		session, err := p.sessionStore.CreateSession(userID, numericOrgID, sessionTitle, []SessionMessage{{
			Role:    "user",
			Content: userPrompt,
		}})
		if err != nil {
			p.logger.Error("Failed to create session", "error", err)
			http.Error(w, "Failed to create session", http.StatusInternalServerError)
			return
		}
		sessionID = session.ID
		if runModel != "" {
			if err := persistSessionModel(p.sessionStore, sessionID, userID, numericOrgID, runModel); err != nil {
				p.logger.Error("Failed to persist session model", "error", err, "sessionId", sessionID)
				http.Error(w, "Failed to persist session model", http.StatusInternalServerError)
				return
			}
		}

		if err := p.sessionStore.SetCurrentSessionID(userID, numericOrgID, sessionID); err != nil {
			p.logger.Warn("Failed to set current session ID", "error", err)
		}
	}

	identity := llmIdentityFromRequest(r)
	identity.OrgName = req.OrgName
	identity.RunID = runID
	identity.SessionID = sessionID
	extraFields, err := p.llmFields.Render(identity)
	if err != nil {
		p.logger.Error("Failed to render llmRequestFields", "error", err)
		http.Error(w, "LLM request fields are misconfigured", http.StatusInternalServerError)
		return
	}

	effectiveRunModel := runModel
	if effectiveRunModel == "" {
		if m := skills.ModelPreference(activation); m != "" {
			effectiveRunModel = m
			modelSource = "skill"
		} else {
			effectiveRunModel = selectAgentModelForTask(req.Type, req.Message)
			modelSource = "auto"
		}
	}

	// Keep the large model for the rest of the session. Selection above looks
	// only at the current message, and follow-ups ("yes", "create it") carry no
	// large-signal word, so a complex task would silently downgrade mid-way.
	// Persisting is idempotent and only happens when a non-session source
	// picked large, so an explicit later choice still wins.
	if shouldPersistAutoModel(modelSource, effectiveRunModel) {
		if err := persistSessionModel(p.sessionStore, sessionID, userID, numericOrgID, effectiveRunModel); err != nil {
			p.logger.Warn("Failed to persist session model", "error", err)
		}
	}
	if err := p.sessionStore.SetActiveRunID(sessionID, userID, numericOrgID, runID); err != nil {
		p.logger.Warn("Failed to set active run ID", "error", err)
	}
	p.runStore.CreateRun(runID, userID, numericOrgID, sessionID)

	p.logger.Info("Agent run request",
		"role", userRole,
		"orgID", orgID,
		"runId", runID,
		"sessionId", sessionID,
		"messageCount", len(messages),
		"type", req.Type,
		"skills", strings.Join(activeSkillNames, ","),
		"model", effectiveRunModel,
		"modelSource", modelSource,
	)

	span.SetAttributes(
		attribute.String("org_id", orgID),
		attribute.String("user_role", string(userRole)),
		attribute.String("session_id", sessionID),
	)

	eventCh := make(chan agent.SSEEvent, 16)

	maxIterations := skills.IterationBudget(activation)
	if maxIterations == 0 {
		maxIterations = resolveMaxIterations(req.Type, req.Message)
	}

	loopReq := agent.LoopRequest{
		Messages:           messages,
		SystemPrompt:       systemPrompt,
		MaxTotalTokens:     p.settings.MaxTotalTokens,
		RecentMessageCount: p.settings.RecentMessageCount,
		ContextLimits:      contextLimitsFromSettings(p.settings),
		MaxIterations:      maxIterations,
		Model:              effectiveRunModel,
		ReasoningEffort:    req.ReasoningEffort,
		LLMRequestFields:   extraFields,
		AllowModelFallback: (modelSource == "auto" || modelSource == "skill") && effectiveRunModel == "large",
		ConversationType:   req.Type,
		RunID:              runID,
		SessionID:          sessionID,
		ActiveSkillsEvent:  skillEventInfos(activation.Skills),
		AvailableSkills:    skillSpecs(toolCtx.SkillsCatalog),
		LoadSkill: func(ctx context.Context, name, file string) (string, error) {
			return p.skillRegistry.Load(name, file, toolCtx)
		},
		GrafanaURL:           grafanaURL,
		AuthToken:            saToken,
		UserRole:             userRole,
		UserID:               userID,
		OrgID:                orgID,
		OrgName:              req.OrgName,
		ScopeOrgID:           req.ScopeOrgID,
		ExcludeToolNames:     graphitiWriteToolNames,
		MCPServers:           p.settingsForFilter(),
		ApprovalPolicy:       p.settings.ApprovalPolicy,
		MaxParallelToolCalls: p.settings.MaxParallelToolCalls,
		ServiceTopology:      toolCtx.ServiceTopology,
		ToolSearch:           p.settings.ToolSearch,
		RegisterApproval:     p.approvalRegistrar(runID),
		CheckApprovalGrant:   p.approvalGrantChecker(sessionID),
	}

	detachedCtx := context.WithoutCancel(ctx)
	runCtx, runCancel := context.WithCancel(detachedCtx)

	p.runCancelsMu.Lock()
	p.runCancels[runID] = runCancel
	p.runCancelsMu.Unlock()

	go p.agentLoop.Run(runCtx, loopReq, eventCh)
	go func() {
		p.consumeAgentEvents(runID, sessionID, userID, userLogin, numericOrgID, req.OrgName, effectiveRunModel, eventCh)
		runCancel()
		p.runCancelsMu.Lock()
		delete(p.runCancels, runID)
		p.runCancelsMu.Unlock()
	}()

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"runId":       runID,
		"sessionId":   sessionID,
		"status":      RunStatusRunning,
		"model":       effectiveRunModel,
		"modelSource": modelSource,
	})
}

func (p *Plugin) consumeAgentEvents(runID, sessionID string, userID int64, userLogin string, orgID int64, orgName string, effectiveModel string, eventCh <-chan agent.SSEEvent) {
	var lastEvent agent.SSEEvent
	var allEvents []agent.SSEEvent
	for event := range eventCh {
		// Persist session stats before exposing the done event to reconnecting
		// clients. The frontend refreshes sessions as soon as it sees done, so
		// incrementing after the loop would race with GET /stats returning zeros.
		if event.Type == "done" && sessionID != "" {
			if de, ok := event.Data.(agent.DoneEvent); ok {
				delta := SessionStatsDelta{
					RunCount:         1,
					TotalIterations:  de.TotalIterations,
					ToolCallCount:    de.ToolCallCount,
					PromptTokens:     de.PromptTokens,
					CompletionTokens: de.CompletionTokens,
					TotalTokens:      de.TotalTokens,
				}
				if err := p.sessionStore.IncrementStats(sessionID, userID, orgID, delta); err != nil {
					p.logger.Warn("Failed to increment session stats", "error", err, "sessionId", sessionID)
				}
			}
		}

		p.runStore.AppendEvent(runID, event)
		allEvents = append(allEvents, event)
		lastEvent = event
	}

	userStr := fmt.Sprintf("%d", userID)
	orgStr := fmt.Sprintf("%d", orgID)
	orgName = sanitizeOrgNameLabel(orgName)

	runCancelled := false
	switch lastEvent.Type {
	case "done":
		p.runStore.FinishRun(runID, RunStatusCompleted, "")
		var usageMap map[string]agent.ModelUsage
		if de, ok := lastEvent.Data.(agent.DoneEvent); ok {
			usageMap = de.UsageByModel
		} else if pdone, ok := lastEvent.Data.(*agent.DoneEvent); ok && pdone != nil {
			usageMap = pdone.UsageByModel
		}

		if len(usageMap) == 0 {
			if de, ok := lastEvent.Data.(agent.DoneEvent); ok && de.TotalTokens > 0 {
				modelKey := effectiveModel
				if modelKey == "" {
					modelKey = "base"
				}
				agentUserTokens.WithLabelValues(userStr, userLogin, modelKey, "prompt", orgStr, orgName).Add(float64(de.PromptTokens))
				agentUserTokens.WithLabelValues(userStr, userLogin, modelKey, "completion", orgStr, orgName).Add(float64(de.CompletionTokens))
			}
		} else {
			for model, usage := range usageMap {
				agentUserTokens.WithLabelValues(userStr, userLogin, model, "prompt", orgStr, orgName).Add(float64(usage.PromptTokens))
				agentUserTokens.WithLabelValues(userStr, userLogin, model, "completion", orgStr, orgName).Add(float64(usage.CompletionTokens))
			}
		}

	case "error":
		var errMsg string
		if ee, ok := lastEvent.Data.(agent.ErrorEvent); ok {
			errMsg = ee.Message
		}
		p.runStore.FinishRun(runID, RunStatusFailed, errMsg)
	case "":
		p.runCancelsMu.Lock()
		_, stillCancellable := p.runCancels[runID]
		p.runCancelsMu.Unlock()

		if !stillCancellable {
			runCancelled = true
			p.runStore.FinishRun(runID, RunStatusCancelled, "run cancelled by user")
		} else {
			p.runStore.FinishRun(runID, RunStatusFailed, "agent terminated without producing events")
		}
	default:
		// No done and no error event: the loop returned early, which in practice
		// is a cancelled context (the client called /cancel).
		runCancelled = true
		p.runStore.FinishRun(runID, RunStatusCancelled, "")
	}

	if sessionID != "" {
		assistantMsg := withCancelledMarker(reconstructAssistantMessage(allEvents), runCancelled)
		if err := p.sessionStore.AppendMessages(sessionID, userID, orgID, []SessionMessage{assistantMsg}); err != nil {
			p.logger.Warn("Failed to append assistant message to session", "error", err, "sessionId", sessionID)
		}
		p.sessionStore.ClearActiveRunID(sessionID, userID, orgID)

		if lastEvent.Type == "done" && p.settings.GraphitiAutoSaveSessionsEnabled && p.isGraphitiAvailable() {
			p.autoSaveSessionToGraphiti(sessionID, userID, orgID)
		}
	}
}

// autoSaveSessionToGraphiti feeds a session's messages into the knowledge
// graph after every completed run, mirroring the manual "Feed to Knowledge
// Graph" action (handleGraphitiIngestSession) so investigation findings are
// captured when enabled. Enable via settings.graphitiAutoSaveSessionsEnabled.
// Best-effort: failures are logged, never surfaced mid-conversation.
func (p *Plugin) autoSaveSessionToGraphiti(sessionID string, userID, orgID int64) {
	session, err := p.sessionStore.GetSession(sessionID, userID, orgID)
	if err != nil {
		p.logger.Warn("Auto-save: failed to load session", "error", err, "sessionId", sessionID)
		return
	}

	messages := make([]ingestSessionMessage, len(session.Messages))
	for i, m := range session.Messages {
		messages[i] = ingestSessionMessage{Role: m.Role, Content: m.Content}
	}

	body, count := buildSessionMemoryBody(messages)
	if count == 0 {
		return
	}

	if err := ingestGraphitiMemory(
		p.mcpProxy,
		orgID,
		"investigation_session",
		body,
		"message",
		"Ask O11y investigation session (auto-saved)",
	); err != nil {
		p.logger.Warn("Auto-save: failed to ingest session into knowledge graph",
			"error", err, "sessionId", sessionID, "orgID", orgID)
	}
}

func initSSEWriter(w http.ResponseWriter) (http.Flusher, bool) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "Streaming not supported", http.StatusInternalServerError)
		return nil, false
	}

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")

	return flusher, true
}

func (p *Plugin) getAuthorizedRun(w http.ResponseWriter, r *http.Request, runID string) (*AgentRun, bool) {
	run, err := p.runStore.GetRun(runID)
	if err != nil {
		http.Error(w, "Run not found", http.StatusNotFound)
		return nil, false
	}

	if run.OrgID != getOrgID(r) || run.UserID != getUserID(r) {
		http.Error(w, "Access denied", http.StatusForbidden)
		return nil, false
	}

	return run, true
}

func (p *Plugin) approvalRegistrar(runID string) agent.ApprovalRegistrar {
	return func(ctx context.Context, request agent.ApprovalRequestEvent) (agent.ApprovalWaitFunc, error) {
		broker := p.approvalBroker
		if broker == nil {
			broker = NewInMemoryApprovalBroker()
			p.approvalBroker = broker
		}
		return broker.Register(ctx, runID, request)
	}
}

func (p *Plugin) approvalGrantChecker(sessionID string) agent.ApprovalGrantChecker {
	return func(ctx context.Context, request agent.ApprovalRequestEvent) (bool, error) {
		store := p.approvalGrants
		if store == nil {
			store = NewInMemoryApprovalGrantStore()
			p.approvalGrants = store
		}
		return store.Has(ctx, sessionID, request.ToolName)
	}
}

func (p *Plugin) handleAgentRuns(w http.ResponseWriter, r *http.Request) {
	path := r.URL.Path
	prefix := "/api/agent/runs/"
	if !strings.HasPrefix(path, prefix) {
		http.Error(w, "Invalid path format", http.StatusBadRequest)
		return
	}

	remainder := strings.TrimPrefix(path, prefix)
	if remainder == "" {
		http.Error(w, "Run ID required", http.StatusBadRequest)
		return
	}

	if strings.Contains(remainder, "/approvals/") {
		parts := strings.Split(remainder, "/")
		if len(parts) != 3 || parts[1] != "approvals" {
			http.Error(w, "Invalid approval path format", http.StatusBadRequest)
			return
		}
		runID, approvalID := parts[0], parts[2]
		if r.Method != http.MethodPost {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		if !isValidSecureID(runID) || !isValidApprovalID(approvalID) {
			http.Error(w, "Invalid approval path identifiers", http.StatusBadRequest)
			return
		}
		p.handleAgentApproval(w, r, runID, approvalID)
		return
	}

	if runID, isCancel := strings.CutSuffix(remainder, "/cancel"); isCancel {
		if r.Method != http.MethodPost {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		if !isValidSecureID(runID) {
			http.Error(w, "Invalid run ID format", http.StatusBadRequest)
			return
		}
		p.handleCancelRun(w, r, runID)
		return
	}

	if r.Method != http.MethodGet {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	runID, isEvents := strings.CutSuffix(remainder, "/events")
	if !isValidSecureID(runID) {
		http.Error(w, "Invalid run ID format", http.StatusBadRequest)
		return
	}

	if isEvents {
		p.handleAgentRunEvents(w, r, runID)
		return
	}

	run, ok := p.getAuthorizedRun(w, r, runID)
	if !ok {
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(run)
}

type approvalDecisionRequest struct {
	Decision      string `json:"decision"`
	Comment       string `json:"comment,omitempty"`
	ApprovalScope string `json:"approvalScope,omitempty"`
}

func (p *Plugin) handleAgentApproval(w http.ResponseWriter, r *http.Request, runID, approvalID string) {
	run, ok := p.getAuthorizedRun(w, r, runID)
	if !ok {
		return
	}
	role := getUserRole(r)
	if role != "Admin" && role != "Editor" {
		http.Error(w, "Access denied", http.StatusForbidden)
		return
	}

	var req approvalDecisionRequest
	if err := decodeJSONBody(w, r, &req, maxRequestBodyBytes); err != nil {
		return
	}
	decision := normalizeApprovalDecision(req.Decision)
	if decision == "" {
		http.Error(w, "Invalid approval decision", http.StatusBadRequest)
		return
	}

	resolved := agent.ApprovalResolvedEvent{
		ApprovalID: approvalID,
		Decision:   decision,
		Comment:    strings.TrimSpace(req.Comment),
		ResolvedAt: time.Now().UTC().Format(time.RFC3339),
	}
	approveAlways := decision == "approved" && normalizeApprovalScope(req.ApprovalScope) == "always"
	if approveAlways && resolved.Comment == "" {
		resolved.Comment = "approved always for this session"
	}

	broker := p.approvalBroker
	if broker == nil {
		broker = NewInMemoryApprovalBroker()
		p.approvalBroker = broker
	}

	delivered, err := broker.Resolve(r.Context(), runID, resolved)
	if err != nil {
		var conflict *approvalConflictError
		switch {
		case errors.As(err, &conflict):
			http.Error(w, approvalAlreadyResolvedMessage(conflict.decision), http.StatusConflict)
			return
		case errors.Is(err, errApprovalNotPending):
			if existing, exists := resolvedApprovalFromRun(run, approvalID); exists {
				if existing.Decision == decision {
					w.Header().Set("Content-Type", "application/json")
					json.NewEncoder(w).Encode(existing)
					return
				}
				http.Error(w, approvalAlreadyResolvedMessage(existing.Decision), http.StatusConflict)
				return
			}
			http.Error(w, "Approval is not pending or has expired", http.StatusConflict)
			return
		default:
			p.logger.Warn("Failed to resolve approval", "error", err, "runId", runID, "approvalId", approvalID)
			http.Error(w, "Approval delivery failed", http.StatusGatewayTimeout)
			return
		}
	}
	if delivered.Decision != decision {
		http.Error(w, approvalAlreadyResolvedMessage(delivered.Decision), http.StatusConflict)
		return
	}
	if approveAlways {
		if err := p.grantToolApproval(r.Context(), run, approvalID); err != nil {
			p.logger.Warn("Failed to persist approval grant", "error", err, "runId", runID, "approvalId", approvalID)
		}
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(delivered)
}

func (p *Plugin) grantToolApproval(ctx context.Context, run *AgentRun, approvalID string) error {
	if run == nil || run.Trace == nil {
		return fmt.Errorf("run trace is unavailable")
	}
	var matched *RunApproval
	for i := range run.Trace.Approvals {
		if run.Trace.Approvals[i].ApprovalID == approvalID {
			matched = &run.Trace.Approvals[i]
			break
		}
	}
	if matched == nil || strings.TrimSpace(matched.ToolName) == "" {
		return fmt.Errorf("approval request metadata is unavailable")
	}

	store := p.approvalGrants
	if store == nil {
		store = NewInMemoryApprovalGrantStore()
		p.approvalGrants = store
	}
	return store.Grant(ctx, ApprovalGrant{
		ToolName:  matched.ToolName,
		Risk:      matched.Risk,
		Reason:    matched.Reason,
		SessionID: run.SessionID,
		CreatedAt: time.Now().UTC(),
	})
}

func resolvedApprovalFromRun(run *AgentRun, approvalID string) (agent.ApprovalResolvedEvent, bool) {
	if run == nil || run.Trace == nil {
		return agent.ApprovalResolvedEvent{}, false
	}
	for _, approval := range run.Trace.Approvals {
		if approval.ApprovalID != approvalID || approval.Decision == "" {
			continue
		}
		resolvedAt := ""
		if approval.ResolvedAt != nil {
			resolvedAt = approval.ResolvedAt.UTC().Format(time.RFC3339)
		}
		return agent.ApprovalResolvedEvent{
			ApprovalID: approval.ApprovalID,
			Decision:   approval.Decision,
			Comment:    approval.Comment,
			ResolvedAt: resolvedAt,
		}, true
	}
	return agent.ApprovalResolvedEvent{}, false
}

func approvalAlreadyResolvedMessage(decision string) string {
	if decision == "" {
		return "Approval already resolved"
	}
	return fmt.Sprintf("Approval already resolved as %s", decision)
}

func (p *Plugin) handleCancelRun(w http.ResponseWriter, r *http.Request, runID string) {
	run, ok := p.getAuthorizedRun(w, r, runID)
	if !ok {
		return
	}

	if run.Status != RunStatusRunning {
		http.Error(w, "Run is not running", http.StatusConflict)
		return
	}

	p.runCancelsMu.Lock()
	cancelFn, exists := p.runCancels[runID]
	p.runCancelsMu.Unlock()

	if exists {
		cancelFn()
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{"status": "cancelled"})
}

func (p *Plugin) handleAgentRunEvents(w http.ResponseWriter, r *http.Request, runID string) {
	if _, ok := p.getAuthorizedRun(w, r, runID); !ok {
		return
	}

	run, subscriberCh, unsub, err := p.runStore.SubscribeAndSnapshot(runID)
	if err != nil {
		http.Error(w, "Run not found", http.StatusNotFound)
		return
	}
	if unsub != nil {
		defer unsub()
	}

	flusher, ok := initSSEWriter(w)
	if !ok {
		return
	}

	lastEmitted := int64(-1)
	for _, event := range run.Events {
		data, err := agent.MarshalSSE(event)
		if err != nil {
			p.logger.Error("Failed to marshal SSE event during replay", "error", err, "runId", runID, "eventType", event.Type)
			continue
		}
		if _, err := w.Write(data); err != nil {
			return
		}
		lastEmitted = event.Sequence
	}
	flusher.Flush()

	if subscriberCh == nil {
		return
	}

	// SSE keepalive: send comment lines to prevent proxy idle timeouts.
	// Also select on r.Context().Done() since httpadapter's Write never
	// returns an error, so we can't detect client disconnection via writes.
	keepalive := time.NewTicker(15 * time.Second)
	defer keepalive.Stop()

	for {
		select {
		case event, ok := <-subscriberCh:
			if !ok {
				return
			}
			if event.Sequence <= lastEmitted {
				continue
			}
			// Pub/sub is at-most-once, so a dropped message leaves a hole that a
			// later delivered event (including the terminal one) would paper over.
			// Close the stream instead: the client's reconnect replays the durable
			// list, which is complete.
			if lastEmitted >= 0 && event.Sequence > lastEmitted+1 {
				p.logger.Warn("Gap in live run event sequence, closing stream so the client replays from storage",
					"runId", runID, "expected", lastEmitted+1, "received", event.Sequence)
				return
			}
			data, err := agent.MarshalSSE(event)
			if err != nil {
				p.logger.Error("Failed to marshal SSE event", "error", err, "runId", runID, "eventType", event.Type)
				continue
			}
			w.Write(data)
			flusher.Flush()
			lastEmitted = event.Sequence
		case <-keepalive.C:
			w.Write([]byte(": keepalive\n\n"))
			flusher.Flush()
		case <-r.Context().Done():
			p.logger.Debug("Client disconnected during SSE reconnect stream", "runId", runID)
			return
		}
	}
}

func (p *Plugin) handlePromptDefaults(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	// The investigation/performance user-prompt templates now live only in the
	// bundled skills. Those two keys were removed from the contract on
	// 2026-12-01, together with the settings fields that fed them.
	defaults := map[string]string{
		"defaultSystemPrompt": DefaultSystemPrompt,
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(defaults)
}

// handleSkills lists skill metadata for the chat slash commands and the
// AppConfig Skills tab. Safe for all roles; hidden skills are excluded —
// they are never offered to users or the model. Admins may pass
// ?include=content to receive every skill (hidden included) with its
// SKILL.md source for the editor.
func (p *Plugin) handleSkills(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var infos []skills.Info
	if r.URL.Query().Get("include") == "content" {
		if getUserRole(r) != "Admin" {
			http.Error(w, "Admin role required to read skill content", http.StatusForbidden)
			return
		}
		infos = p.skillRegistry.InfosWithContent()
	} else {
		infos = p.skillRegistry.PublicInfos()
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"skills": infos,
	})
}

func skillSpecs(list []*skills.Skill) []agent.SkillSpec {
	if len(list) == 0 {
		return nil
	}
	out := make([]agent.SkillSpec, 0, len(list))
	for _, s := range list {
		out = append(out, agent.SkillSpec{Name: s.Name, Description: s.Description})
	}
	return out
}

func skillEventInfos(list []*skills.Skill) []agent.RunStartedSkill {
	if len(list) == 0 {
		return nil
	}
	out := make([]agent.RunStartedSkill, 0, len(list))
	for _, s := range list {
		out = append(out, agent.RunStartedSkill{Name: s.Name, Description: s.Description})
	}
	return out
}

func (p *Plugin) handleAgentEvals(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if !p.settings.AgentEvalCaptureEnabled {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]interface{}{
			"enabled": false,
			"evals":   []AgentEvalResult{},
		})
		return
	}

	runs, err := p.runStore.ListRuns(getUserID(r), getOrgID(r), parseLimitQuery(r, 20))
	if err != nil {
		p.logger.Warn("Failed to list runs for evals", "error", err)
		http.Error(w, "Failed to list agent evals", http.StatusInternalServerError)
		return
	}
	results := make([]AgentEvalResult, 0, len(runs))
	for _, run := range runs {
		results = append(results, scoreAgentRun(run))
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"enabled": true,
		"evals":   results,
	})
}

func (p *Plugin) handleAgentEvalRun(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if !p.settings.AgentEvalCaptureEnabled {
		http.Error(w, "Agent eval capture is disabled", http.StatusNotFound)
		return
	}
	role := getUserRole(r)
	if role != "Admin" && role != "Editor" {
		http.Error(w, "Access denied", http.StatusForbidden)
		return
	}

	var req agentEvalRunRequest
	if err := decodeOptionalJSONBody(w, r, &req, maxRequestBodyBytes); err != nil {
		return
	}

	var results []AgentEvalResult
	if req.RunID != "" {
		run, ok := p.getAuthorizedRun(w, r, req.RunID)
		if !ok {
			return
		}
		results = []AgentEvalResult{scoreAgentRun(run)}
	} else {
		runs, err := p.runStore.ListRuns(getUserID(r), getOrgID(r), defaultEvalLimit(req.Limit))
		if err != nil {
			p.logger.Warn("Failed to list runs for eval execution", "error", err)
			http.Error(w, "Failed to run agent evals", http.StatusInternalServerError)
			return
		}
		results = make([]AgentEvalResult, 0, len(runs))
		for _, run := range runs {
			results = append(results, scoreAgentRun(run))
		}
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"status":  "completed",
		"results": results,
	})
}

func (p *Plugin) handleAgentTopology(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	maxNodes := topologyLimitFromQuery(r, "maxNodes", defaultTopologyMaxNodes, hardTopologyMaxNodes)
	maxEdges := topologyLimitFromQuery(r, "maxEdges", defaultTopologyMaxEdges, hardTopologyMaxEdges)

	tools, err := p.mcpProxy.ListTools()
	if err != nil {
		p.logger.Warn("Failed to list tools for topology", "error", mcp.RedactError(err))
		http.Error(w, "Failed to load topology tools", http.StatusInternalServerError)
		return
	}
	if !hasGraphitiMemoryTool(tools) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(AgentTopologyResponse{
			Enabled: false,
			Source:  "graphiti",
			Nodes:   []TopologyNode{},
			Edges:   []TopologyEdge{},
		})
		return
	}
	toolName := findGraphitiSearchFactsTool(tools)
	if toolName == "" {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(AgentTopologyResponse{
			Enabled:  true,
			Source:   "graphiti",
			Nodes:    []TopologyNode{},
			Edges:    []TopologyEdge{},
			Warnings: []string{"graphiti_search_memory_facts tool is not available"},
		})
		return
	}

	orgID := getOrgID(r)
	query := strings.TrimSpace(r.URL.Query().Get("query"))
	if query == "" {
		query = graphitiTopologyFactQuery()
	}
	result, err := p.mcpProxy.CallToolWithContext(
		r.Context(),
		toolName,
		graphitiSearchFactsArgs(tools, toolName, orgID, query, maxEdges),
		strconv.FormatInt(orgID, 10),
		"Org"+strconv.FormatInt(orgID, 10),
		"",
	)
	if err != nil {
		p.logger.Warn("Failed to query Graphiti topology", "error", err)
		http.Error(w, "Failed to load topology", http.StatusInternalServerError)
		return
	}

	factBodies := []string{graphitiToolBody(result)}
	nodeBodies := []string{}
	topologyNodes := []graphitiTopologyNode{}
	nodeToolName := findGraphitiSearchNodesTool(tools)
	nodeWarnings := []string{}
	if nodeToolName == "" {
		nodeWarnings = append(nodeWarnings, "graphiti_search_nodes tool is not available; falling back to text-only topology parsing")
	} else {
		for _, nodeQuery := range graphitiTopologyNodeQueries() {
			nodeResult, nodeErr := p.mcpProxy.CallToolWithContext(
				r.Context(),
				nodeToolName,
				graphitiSearchNodesArgs(tools, nodeToolName, orgID, nodeQuery.query, hardTopologyMaxNodes, nodeQuery.entityTypes),
				strconv.FormatInt(orgID, 10),
				"Org"+strconv.FormatInt(orgID, 10),
				"",
			)
			if nodeErr != nil {
				p.logger.Warn("Failed to query Graphiti topology nodes", "error", nodeErr, "query", nodeQuery.query)
				nodeWarnings = append(nodeWarnings, "Graphiti topology node lookup failed; some relationships may be inferred from text")
				continue
			}
			if nodeResult != nil && nodeResult.IsError {
				nodeWarnings = append(nodeWarnings, "Graphiti topology node lookup returned an error; some relationships may be inferred from text")
			}
			if body := graphitiToolBody(nodeResult); body != "" {
				nodeBodies = append(nodeBodies, body)
				topologyNodes = append(topologyNodes, extractGraphitiTopologyNodes(body)...)
			}
		}
	}

	if graphitiSearchFactsSupportsCenterNode(tools, toolName) && len(topologyNodes) > 0 {
		// Bound centered fact lookups to a small cap independent of the display
		// node limit — each center node is a sequential MCP call, so using
		// maxNodes (up to 500) here can cause a call storm and gateway timeouts.
		centerNodes := topologyCenterNodes(topologyNodes, min(maxNodes, maxTopologyCenterFactLookups))
		centerFactLimit := topologyCenteredFactLimit(maxEdges, len(centerNodes))
		for _, node := range centerNodes {
			nodeResult, nodeErr := p.mcpProxy.CallToolWithContext(
				r.Context(),
				toolName,
				graphitiSearchFactsForNodeArgs(tools, toolName, orgID, graphitiTopologyFactQuery(), centerFactLimit, node.UUID),
				strconv.FormatInt(orgID, 10),
				"Org"+strconv.FormatInt(orgID, 10),
				"",
			)
			if nodeErr != nil {
				p.logger.Warn("Failed to query Graphiti centered topology facts", "error", nodeErr, "node", node.Name)
				nodeWarnings = append(nodeWarnings, "Graphiti centered topology lookup failed; some relationships may be missing")
				continue
			}
			if nodeResult != nil && nodeResult.IsError {
				nodeWarnings = append(nodeWarnings, "Graphiti centered topology lookup returned an error; some relationships may be missing")
			}
			if body := graphitiToolBody(nodeResult); body != "" {
				factBodies = append(factBodies, body)
			}
		}
	}

	response := parseGraphitiTopologyBodies(factBodies, nodeBodies)
	response.Enabled = true
	response.Source = "graphiti"
	if result != nil && result.IsError {
		response.Warnings = append(response.Warnings, "Graphiti topology query returned an error")
	}
	response.Warnings = append(response.Warnings, uniqueStrings(nodeWarnings)...)
	response = limitTopologyResponse(response, maxNodes, maxEdges)
	if len(response.Nodes) == 0 {
		response.Warnings = append(response.Warnings, "No service topology facts matched the current organization")
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(response)
}

func topologyLimitFromQuery(r *http.Request, key string, fallback, hardMax int) int {
	raw := strings.TrimSpace(r.URL.Query().Get(key))
	if raw == "" {
		return fallback
	}
	value, err := strconv.Atoi(raw)
	if err != nil {
		return fallback
	}
	return sanitizeTopologyLimit(value, fallback, hardMax)
}

func (p *Plugin) handleDefault(w http.ResponseWriter, r *http.Request) {
	p.logger.Info("Default handler", "path", r.URL.Path, "method", r.Method)

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)

	response := map[string]interface{}{
		"message": "Consensys Assistant Backend Plugin",
		"path":    r.URL.Path,
	}

	json.NewEncoder(w).Encode(response)
}

func getUserID(r *http.Request) int64 {
	pluginContext := httpadapter.PluginConfigFromContext(r.Context())
	if pluginContext.User != nil && pluginContext.User.Login != "" {
		h := fnv.New64a()
		h.Write([]byte(pluginContext.User.Login))
		return int64(h.Sum64() & 0x7FFFFFFFFFFFFFFF)
	}

	// No X-Grafana-User-Id header fallback: the value is client-controllable
	// and would allow forging another user's identity.
	return 0
}

func getUserLogin(r *http.Request) string {
	pluginContext := httpadapter.PluginConfigFromContext(r.Context())
	if pluginContext.User != nil && pluginContext.User.Login != "" {
		return pluginContext.User.Login
	}
	if pluginContext.User != nil && pluginContext.User.Email != "" {
		return pluginContext.User.Email
	}
	return "unknown"
}

// isGraphitiAvailable returns true when the graphiti MCP server is registered
// and has initialized its tools (i.e. graphiti_add_memory is in the tool list).
func (p *Plugin) isGraphitiAvailable() bool {
	tools, _ := p.mcpProxy.ListTools()
	return hasGraphitiMemoryTool(tools)
}

// handleGraphitiStatus returns the knowledge graph connection status by calling
// the graphiti_get_status MCP tool.
func (p *Plugin) handleGraphitiStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	enabled := p.isGraphitiAvailable()
	connected := false
	if enabled {
		result, err := p.mcpProxy.CallTool("graphiti_get_status", map[string]interface{}{})
		connected = err == nil && result != nil && !result.IsError
		if err != nil {
			p.logger.Warn("Knowledge graph status check failed", "error", err)
		}
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"enabled":   enabled,
		"connected": connected,
	})
}

// handleGraphitiDiscover triggers a hidden discovery agent session that explores
// the full observability environment and ingests the findings into the knowledge graph.
func (p *Plugin) handleGraphitiDiscover(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	// A discovery run launches an expensive LLM agent loop (with approvals off)
	// and writes into the org-scoped knowledge graph, so restrict it to
	// privileged roles and rate-limit it.
	role := getUserRole(r)
	if role != "Admin" && role != "Editor" {
		http.Error(w, "Access denied", http.StatusForbidden)
		return
	}
	if p.agentRateLimiter != nil && !p.agentRateLimiter.CheckLimit(getUserID(r)) {
		http.Error(w, "Rate limit exceeded, please try again later", http.StatusTooManyRequests)
		return
	}
	if !p.isGraphitiAvailable() {
		http.Error(w, "Knowledge graph not available", http.StatusServiceUnavailable)
		return
	}

	cfg := backend.GrafanaConfigFromContext(r.Context())
	if cfg == nil {
		p.logger.Error("Grafana configuration not available for discovery run")
		http.Error(w, "Grafana configuration not available", http.StatusInternalServerError)
		return
	}
	saToken, err := cfg.PluginAppClientSecret()
	if err != nil {
		p.logger.Warn("Service account token not available for discovery run", "error", err)
		saToken = ""
	}

	grafanaURL, urlSource := resolveGrafanaURL(p.settings, cfg)
	p.logger.Debug("Resolved Grafana URL for discovery run", "url", mcp.RedactURL(grafanaURL), "source", urlSource)

	if err := p.ensureBuiltInMCPRegistered(saToken, grafanaURL); err != nil {
		p.logger.Error("Failed to register built-in MCP server", "error", err)
		http.Error(w, "Failed to initialize MCP server", http.StatusInternalServerError)
		return
	}

	orgID := getOrgID(r)
	userID := getUserID(r)
	userRole := getUserRole(r)

	runID, err := generateShareID()
	if err != nil {
		p.logger.Error("Failed to generate discovery run ID", "error", err)
		http.Error(w, "Failed to generate run ID", http.StatusInternalServerError)
		return
	}

	identity := llmIdentityFromRequest(r)
	identity.OrgName = "Org" + strconv.FormatInt(orgID, 10)
	identity.RunID = runID
	extraFields, err := p.llmFields.Render(identity)
	if err != nil {
		p.logger.Error("Failed to render llmRequestFields for discovery run", "error", err)
		http.Error(w, "LLM request fields are misconfigured", http.StatusInternalServerError)
		return
	}

	p.runStore.CreateRun(runID, userID, orgID)

	loopReq := agent.LoopRequest{
		Messages:           []agent.Message{{Role: "user", Content: GraphitiDiscoveryMessage}},
		SystemPrompt:       GraphitiDiscoverySystemPrompt,
		MaxTotalTokens:     p.settings.MaxTotalTokens,
		RecentMessageCount: p.settings.RecentMessageCount,
		ContextLimits:      contextLimitsFromSettings(p.settings),
		MaxIterations:      GraphitiDiscoveryMaxIter,
		Model:              agentModelLarge,
		LLMRequestFields:   extraFields,
		GrafanaURL:         grafanaURL,
		AuthToken:          saToken,
		UserRole:           userRole,
		OrgID:              strconv.FormatInt(orgID, 10),
		OrgName:            "Org" + strconv.FormatInt(orgID, 10),
		ExcludeToolNames:   graphitiWriteToolNames,
		MCPServers:         p.settingsForFilter(),
		ConversationType:   "discovery",
		ApprovalPolicy:     "off",
		ToolSearch:         p.settings.ToolSearch,
	}

	eventCh := make(chan agent.SSEEvent, GraphitiDiscoveryMaxIter*6)
	detachedCtx := context.WithoutCancel(r.Context())
	runCtx, runCancel := context.WithCancel(detachedCtx)

	p.runCancelsMu.Lock()
	p.runCancels[runID] = runCancel
	p.runCancelsMu.Unlock()

	go p.agentLoop.Run(runCtx, loopReq, eventCh)
	go func() {
		p.consumeDiscoveryEvents(runID, orgID, eventCh)
		runCancel()
		p.runCancelsMu.Lock()
		delete(p.runCancels, runID)
		p.runCancelsMu.Unlock()
	}()

	p.logger.Info("Knowledge graph discovery run started", "runId", runID, "orgID", orgID)

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"runId":  runID,
		"status": RunStatusRunning,
	})
}

// consumeDiscoveryEvents drains the agent event channel, updates run status,
// and — on success — calls graphiti_add_memory with the agent's synthesis.
// We call it from Go rather than letting the agent call it, to avoid Anthropic
// streaming-parser failures when tool argument JSON contains nested JSON content.
func (p *Plugin) consumeDiscoveryEvents(runID string, orgID int64, eventCh <-chan agent.SSEEvent) {
	lastEvent, synthesis := collectDiscoverySynthesis(eventCh, func(event agent.SSEEvent) {
		p.runStore.AppendEvent(runID, event)
	})

	switch lastEvent.Type {
	case "done":
		if synthesis != "" && p.isGraphitiAvailable() {
			if err := ingestGraphitiMemory(
				p.mcpProxy,
				orgID,
				"discovery_synthesis",
				synthesis,
				"text",
				"Service topology discovery - agent synthesis",
			); err != nil {
				p.logger.Warn("Failed to ingest discovery synthesis into knowledge graph", "runId", runID, "error", err)
			} else {
				p.logger.Info("Discovery synthesis ingested into knowledge graph", "runId", runID)
			}
		}
		p.runStore.FinishRun(runID, RunStatusCompleted, "")
		p.logger.Info("Discovery run completed", "runId", runID, "orgID", orgID)
	case "error":
		var errMsg string
		if ee, ok := lastEvent.Data.(agent.ErrorEvent); ok {
			errMsg = ee.Message
		}
		p.runStore.FinishRun(runID, RunStatusFailed, errMsg)
		p.logger.Warn("Discovery run failed", "runId", runID, "error", errMsg)
	default:
		p.runStore.FinishRun(runID, RunStatusCancelled, "")
		p.logger.Warn("Discovery run cancelled", "runId", runID)
	}
}

// ingestSessionRequest is the JSON body for POST /api/graphiti/ingest-session.
type ingestSessionRequest struct {
	Messages []ingestSessionMessage `json:"messages"`
}

type ingestSessionMessage struct {
	Role    string `json:"role"` // "user" | "assistant"
	Content string `json:"content"`
}

// handleGraphitiIngestSession ingests conversation messages from a completed
// investigation session into the knowledge graph. This is the "Feed to Knowledge
// Graph" action — the user opts in to share their investigation findings so
// future sessions can leverage discovered causal relationships.
func (p *Plugin) handleGraphitiIngestSession(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	// Ingested content lands in the org-scoped knowledge graph and is injected
	// into every user's system prompt, so this is a cross-user prompt-injection
	// surface: restrict it to privileged roles and cap the payload.
	role := getUserRole(r)
	if role != "Admin" && role != "Editor" {
		http.Error(w, "Access denied", http.StatusForbidden)
		return
	}
	if p.agentRateLimiter != nil && !p.agentRateLimiter.CheckLimit(getUserID(r)) {
		http.Error(w, "Rate limit exceeded, please try again later", http.StatusTooManyRequests)
		return
	}
	if !p.isGraphitiAvailable() {
		http.Error(w, "Knowledge graph not available", http.StatusServiceUnavailable)
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, GraphitiIngestMaxBodyBytes)

	var req ingestSessionRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	if len(req.Messages) == 0 {
		http.Error(w, "No messages provided", http.StatusBadRequest)
		return
	}
	if len(req.Messages) > GraphitiIngestMaxMessages {
		http.Error(w, "Too many messages in a single ingest request", http.StatusBadRequest)
		return
	}

	orgID := getOrgID(r)
	body, count := buildSessionMemoryBody(req.Messages)

	if count == 0 {
		http.Error(w, "No non-empty messages provided", http.StatusBadRequest)
		return
	}

	if err := ingestGraphitiMemory(
		p.mcpProxy,
		orgID,
		"investigation_session",
		body,
		"message",
		"Ask O11y investigation session",
	); err != nil {
		p.logger.Error("Failed to ingest session into knowledge graph",
			"error", err, "orgID", orgID)
		http.Error(w, "Failed to ingest session", http.StatusInternalServerError)
		return
	}

	p.logger.Info("Session ingested into knowledge graph", "orgID", orgID, "messages", count)

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"ingested": count,
	})
}

func stringPtr(s string) *string {
	return &s
}

func parseLimitQuery(r *http.Request, fallback int) int {
	value, err := strconv.Atoi(r.URL.Query().Get("limit"))
	if err != nil {
		return defaultEvalLimit(fallback)
	}
	return defaultEvalLimit(value)
}

func defaultEvalLimit(limit int) int {
	if limit <= 0 {
		return 20
	}
	if limit > 100 {
		return 100
	}
	return limit
}

func getOrgID(r *http.Request) int64 {
	// Trust only the server-populated plugin context. The X-Grafana-Org-Id
	// header is client-controllable (the frontend itself sends it), so using it
	// for org scoping would allow cross-org access.
	pluginContext := httpadapter.PluginConfigFromContext(r.Context())
	if pluginContext.OrgID > 0 {
		return pluginContext.OrgID
	}
	return 1
}

func isValidApprovalID(id string) bool {
	if id == "" || len(id) > 128 {
		return false
	}
	for _, r := range id {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '_' || r == '-' {
			continue
		}
		return false
	}
	return true
}

func normalizeApprovalDecision(decision string) string {
	switch strings.ToLower(strings.TrimSpace(decision)) {
	case "approved", "approve", "accepted", "accept":
		return "approved"
	case "rejected", "reject", "denied", "deny":
		return "rejected"
	default:
		return ""
	}
}

func normalizeApprovalScope(scope string) string {
	switch strings.ToLower(strings.TrimSpace(scope)) {
	case "always", "tool", "approve_always", "approve-always":
		return "always"
	default:
		return "once"
	}
}

func (p *Plugin) handleCreateShare(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	orgID := getOrgID(r)
	userID := getUserID(r)

	var req struct {
		SessionID      string          `json:"sessionId"`
		SessionData    json.RawMessage `json:"sessionData"`
		ExpiresInDays  *int            `json:"expiresInDays,omitempty"`
		ExpiresInHours *int            `json:"expiresInHours,omitempty"`
	}

	// The payload carries sessionData, the same transcript a session stores, so
	// the cap matches the session cap. A 1 MiB cap would reject a session that
	// saved successfully.
	if err := decodeJSONBody(w, r, &req, maxSessionBodyBytes); err != nil {
		p.logger.Warn("Invalid create-share request body", "error", err)
		return
	}

	if err := ValidateSessionData(req.SessionData); err != nil {
		p.logger.Warn("Invalid session data", "error", err)
		http.Error(w, "Invalid session data", http.StatusBadRequest)
		return
	}

	var sessionData map[string]interface{}
	if err := json.Unmarshal(req.SessionData, &sessionData); err != nil {
		http.Error(w, "Invalid session data format", http.StatusBadRequest)
		return
	}

	if sessionID, ok := sessionData["id"].(string); !ok || sessionID != req.SessionID {
		http.Error(w, "Session ID mismatch", http.StatusBadRequest)
		return
	}

	var expiresInHours *int
	if req.ExpiresInHours != nil {
		if *req.ExpiresInHours <= 0 {
			http.Error(w, "expiresInHours must be positive", http.StatusBadRequest)
			return
		}
		expiresInHours = req.ExpiresInHours
	} else if req.ExpiresInDays != nil {
		if *req.ExpiresInDays <= 0 {
			http.Error(w, "expiresInDays must be positive", http.StatusBadRequest)
			return
		}
		hours := *req.ExpiresInDays * 24
		expiresInHours = &hours
	}

	share, err := p.shareStore.CreateShare(req.SessionID, req.SessionData, orgID, userID, expiresInHours)
	if err != nil {
		if errors.Is(err, ErrShareRateLimit) {
			http.Error(w, "Too many share requests. Please try again later.", http.StatusTooManyRequests)
			return
		}
		p.logger.Error("Failed to create share", "error", err)
		http.Error(w, "Failed to create share", http.StatusInternalServerError)
		return
	}

	shareURL := fmt.Sprintf("/a/%s/shared/%s?orgId=%d", PluginID, share.ShareID, orgID)

	var expiresAtStr *string
	if share.ExpiresAt != nil {
		expStr := share.ExpiresAt.Format(time.RFC3339)
		expiresAtStr = stringPtr(expStr)
	}

	response := map[string]interface{}{
		"shareId":   share.ShareID,
		"shareUrl":  shareURL,
		"expiresAt": expiresAtStr,
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(response)
}

func (p *Plugin) handleGetSharedSession(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	path := r.URL.Path
	if !strings.HasPrefix(path, "/api/sessions/shared/") {
		http.Error(w, "Invalid path format", http.StatusBadRequest)
		return
	}

	shareID := strings.TrimPrefix(path, "/api/sessions/shared/")
	if shareID == "" {
		http.Error(w, "Share ID required", http.StatusBadRequest)
		return
	}

	orgID := getOrgID(r)

	share, err := p.shareStore.GetShare(shareID)
	if err != nil {
		if err.Error() == "share not found" {
			http.Error(w, "Share link not found", http.StatusNotFound)
			return
		}
		if err.Error() == "share expired" {
			http.Error(w, "This share link has expired", http.StatusNotFound)
			return
		}
		p.logger.Error("Failed to get share", "error", err)
		http.Error(w, "Internal server error", http.StatusInternalServerError)
		return
	}

	if share.OrgID != orgID {
		http.Error(w, "You don't have access to this shared session", http.StatusForbidden)
		return
	}

	var sessionData map[string]interface{}
	if err := json.Unmarshal(share.SessionData, &sessionData); err != nil {
		p.logger.Error("Failed to parse session data", "error", err)
		http.Error(w, "Internal server error", http.StatusInternalServerError)
		return
	}

	sessionData["isShared"] = true
	sessionData["sharedBy"] = fmt.Sprintf("%d", share.UserID)

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(sessionData)
}

func (p *Plugin) handleDeleteShare(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodDelete {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	path := r.URL.Path
	if !strings.HasPrefix(path, "/api/sessions/share/") {
		http.Error(w, "Invalid path format", http.StatusBadRequest)
		return
	}

	shareID := strings.TrimPrefix(path, "/api/sessions/share/")
	if shareID == "" {
		http.Error(w, "Share ID required", http.StatusBadRequest)
		return
	}

	userID := getUserID(r)

	share, err := p.shareStore.GetShare(shareID)
	if err != nil {
		if err.Error() == "share not found" || err.Error() == "share expired" {
			http.Error(w, "Share link not found", http.StatusNotFound)
			return
		}
		p.logger.Error("Failed to get share", "error", err)
		http.Error(w, "Internal server error", http.StatusInternalServerError)
		return
	}

	if share.UserID != userID {
		http.Error(w, "You don't have permission to revoke this share", http.StatusForbidden)
		return
	}

	if err := p.shareStore.DeleteShare(shareID); err != nil {
		p.logger.Error("Failed to delete share", "error", err)
		http.Error(w, "Internal server error", http.StatusInternalServerError)
		return
	}

	response := map[string]interface{}{
		"success": true,
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(response)
}

// handleSessionsRoot handles /api/sessions (no trailing slash).
func (p *Plugin) handleSessionsRoot(w http.ResponseWriter, r *http.Request) {
	userID := getUserID(r)
	orgID := getOrgID(r)

	switch r.Method {
	case http.MethodGet:
		sessions, err := p.sessionStore.ListSessions(userID, orgID)
		if err != nil {
			p.logger.Error("Failed to list sessions", "error", err)
			http.Error(w, "Failed to list sessions", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(sessions)

	case http.MethodPost:
		var req struct {
			Title    string           `json:"title"`
			Messages []SessionMessage `json:"messages"`
		}
		if err := decodeJSONBody(w, r, &req, maxSessionBodyBytes); err != nil {
			p.logger.Warn("Invalid create-session request body", "error", err)
			return
		}
		session, err := p.sessionStore.CreateSession(userID, orgID, req.Title, req.Messages)
		if err != nil {
			p.logger.Error("Failed to create session", "error", err)
			http.Error(w, "Failed to create session", http.StatusInternalServerError)
			return
		}
		if err := p.sessionStore.SetCurrentSessionID(userID, orgID, session.ID); err != nil {
			p.logger.Warn("Failed to set current session ID", "error", err)
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		json.NewEncoder(w).Encode(session)

	case http.MethodDelete:
		// Capture the session IDs before the wipe: approval grants are keyed by
		// session, so the list is the only way to find every grant to drop.
		sessions, listErr := p.sessionStore.ListSessions(userID, orgID)
		if listErr != nil {
			p.logger.Warn("Failed to list sessions before delete-all", "error", listErr)
		}
		if err := p.sessionStore.DeleteAllSessions(userID, orgID); err != nil {
			p.logger.Error("Failed to delete all sessions", "error", err)
			http.Error(w, "Failed to delete sessions", http.StatusInternalServerError)
			return
		}
		if p.approvalGrants != nil {
			for _, session := range sessions {
				if err := p.approvalGrants.DeleteSession(r.Context(), session.ID); err != nil {
					p.logger.Warn("Failed to delete approval grants for deleted session", "sessionId", session.ID, "error", err)
				}
			}
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]bool{"success": true})

	default:
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
	}
}

// handleSessionCurrent handles /api/sessions/current.
func (p *Plugin) handleSessionCurrent(w http.ResponseWriter, r *http.Request) {
	userID := getUserID(r)
	orgID := getOrgID(r)

	switch r.Method {
	case http.MethodGet:
		id, err := p.sessionStore.GetCurrentSessionID(userID, orgID)
		if err != nil {
			http.Error(w, "Failed to get current session", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"sessionId": id})

	case http.MethodPut:
		var req struct {
			SessionID string `json:"sessionId"`
		}
		if err := decodeJSONBody(w, r, &req, maxRequestBodyBytes); err != nil {
			p.logger.Warn("Invalid set-current-session request body", "error", err)
			return
		}
		if req.SessionID == "" {
			if err := p.sessionStore.ClearCurrentSessionID(userID, orgID); err != nil {
				http.Error(w, "Failed to clear current session", http.StatusInternalServerError)
				return
			}
		} else {
			if err := p.sessionStore.SetCurrentSessionID(userID, orgID, req.SessionID); err != nil {
				http.Error(w, "Session not found", http.StatusNotFound)
				return
			}
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]bool{"success": true})

	case http.MethodDelete:
		if err := p.sessionStore.ClearCurrentSessionID(userID, orgID); err != nil {
			http.Error(w, "Failed to clear current session", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]bool{"success": true})

	default:
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
	}
}

// handleSessionRouter dispatches /api/sessions/{id}, /api/sessions/{id}/shares,
// and /api/sessions/{id}/stats.
func (p *Plugin) handleSessionRouter(w http.ResponseWriter, r *http.Request) {
	path := r.URL.Path
	prefix := "/api/sessions/"

	// Delegate to share-related handlers based on path prefix.
	if strings.HasPrefix(path, "/api/sessions/shared/") || strings.HasPrefix(path, "/api/sessions/share/") {
		http.Error(w, "Invalid path format", http.StatusBadRequest)
		return
	}

	remainder := strings.TrimPrefix(path, prefix)
	if remainder == "" {
		http.Error(w, "Session ID required", http.StatusBadRequest)
		return
	}

	// /api/sessions/{id}/shares → list shares for session
	if sessionID, isShares := strings.CutSuffix(remainder, "/shares"); isShares {
		if !isValidSecureID(sessionID) {
			http.Error(w, "Invalid session ID format", http.StatusBadRequest)
			return
		}
		p.handleGetSessionShares(w, r, sessionID)
		return
	}

	// /api/sessions/{id}/stats → usage stats for session
	if sessionID, isStats := strings.CutSuffix(remainder, "/stats"); isStats {
		if !isValidSecureID(sessionID) {
			http.Error(w, "Invalid session ID format", http.StatusBadRequest)
			return
		}
		p.handleGetSessionStats(w, r, sessionID)
		return
	}

	// /api/sessions/{id} → CRUD on a single session
	sessionID := remainder
	if !isValidSecureID(sessionID) {
		http.Error(w, "Invalid session ID format", http.StatusBadRequest)
		return
	}

	userID := getUserID(r)
	orgID := getOrgID(r)

	switch r.Method {
	case http.MethodGet:
		session, err := p.sessionStore.GetSession(sessionID, userID, orgID)
		if err != nil {
			http.Error(w, "Session not found", http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(session)

	case http.MethodPut:
		var update SessionUpdate
		if err := decodeJSONBody(w, r, &update, maxSessionBodyBytes); err != nil {
			p.logger.Warn("Invalid update-session request body", "error", err)
			return
		}
		if update.Model != nil {
			http.Error(w, "Session model can only be set by agent run creation", http.StatusBadRequest)
			return
		}
		if err := p.sessionStore.UpdateSession(sessionID, userID, orgID, update); err != nil {
			http.Error(w, "Session not found", http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]bool{"success": true})

	case http.MethodDelete:
		if err := p.sessionStore.DeleteSession(sessionID, userID, orgID); err != nil {
			http.Error(w, "Session not found", http.StatusNotFound)
			return
		}
		if p.approvalGrants != nil {
			if err := p.approvalGrants.DeleteSession(r.Context(), sessionID); err != nil {
				p.logger.Warn("Failed to delete session approval grants", "sessionId", sessionID, "error", err)
			}
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]bool{"success": true})

	default:
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
	}
}

func (p *Plugin) handleGetSessionShares(w http.ResponseWriter, r *http.Request, sessionID string) {
	if r.Method != http.MethodGet {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	if sessionID == "" {
		http.Error(w, "Session ID required", http.StatusBadRequest)
		return
	}

	userID := getUserID(r)

	shares := p.shareStore.GetSharesBySession(sessionID)

	var userShares []map[string]interface{}
	for _, share := range shares {
		if share.UserID == userID {
			shareURL := fmt.Sprintf("/a/%s/shared/%s?orgId=%d", PluginID, share.ShareID, share.OrgID)
			var expiresAtStr *string
			if share.ExpiresAt != nil {
				expStr := share.ExpiresAt.Format(time.RFC3339)
				expiresAtStr = stringPtr(expStr)
			}
			userShares = append(userShares, map[string]interface{}{
				"shareId":   share.ShareID,
				"shareUrl":  shareURL,
				"expiresAt": expiresAtStr,
			})
		}
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(userShares)
}

// handleGetSessionStats returns cumulative usage stats for a session (tokens,
// turns, tool calls), accumulated across all agent runs the session has had.
// Unlike GET /api/sessions/{id}, this omits the full message history so
// callers tracking usage across many sessions don't have to pull transcripts.
func (p *Plugin) handleGetSessionStats(w http.ResponseWriter, r *http.Request, sessionID string) {
	if r.Method != http.MethodGet {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	userID := getUserID(r)
	orgID := getOrgID(r)

	session, err := p.sessionStore.GetSession(sessionID, userID, orgID)
	if err != nil {
		http.Error(w, "Session not found", http.StatusNotFound)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"sessionId":        session.ID,
		"runCount":         session.RunCount,
		"totalIterations":  session.TotalIterations,
		"toolCallCount":    session.ToolCallCount,
		"promptTokens":     session.PromptTokens,
		"completionTokens": session.CompletionTokens,
		"totalTokens":      session.TotalTokens,
		"createdAt":        session.CreatedAt,
		"updatedAt":        session.UpdatedAt,
	})
}

func generateSessionTitleFromType(convType, message, alertName string) string {
	const maxTitleLen = 50
	switch convType {
	case "investigation":
		if alertName == "" {
			alertName = extractAlertNameForTitle(message)
		}
		return truncateTitle(fmt.Sprintf("Alert Investigation: %s", alertName), maxTitleLen)
	case "performance":
		target := extractTargetForTitle(message)
		return truncateTitle(fmt.Sprintf("Performance Analysis: %s", target), maxTitleLen)
	default:
		return truncateTitle(message, maxTitleLen)
	}
}

func trimCaseInsensitivePrefix(s string, prefixes ...string) string {
	lower := strings.ToLower(s)
	for _, p := range prefixes {
		if strings.HasPrefix(lower, p) {
			return strings.TrimSpace(s[len(p):])
		}
	}
	return s
}

func extractAlertNameForTitle(message string) string {
	return trimCaseInsensitivePrefix(strings.TrimSpace(message), "alertname:", "alert:")
}

func extractTargetForTitle(message string) string {
	return trimCaseInsensitivePrefix(strings.TrimSpace(message), "target:")
}

func truncateTitle(s string, maxLen int) string {
	runes := []rune(s)
	if len(runes) <= maxLen {
		return s
	}
	return string(runes[:maxLen-3]) + "..."
}

func reconstructAssistantMessage(events []agent.SSEEvent) SessionMessage {
	var content string
	var tokenUsageRaw json.RawMessage
	var finalReportRaw json.RawMessage
	var evidenceItems []json.RawMessage
	// Merge tool_call_start and tool_call_result by ID so each tool call
	// produces exactly one entry (no duplicates when reopening a session).
	toolCallsByID := make(map[string]map[string]interface{})
	var toolCallOrder []string

	for _, e := range events {
		switch e.Type {
		case "done":
			if de, ok := e.Data.(agent.DoneEvent); ok && de.UsageByModel != nil {
				if data, err := json.Marshal(de.UsageByModel); err == nil {
					tokenUsageRaw = data
				}
			} else if m, ok := e.Data.(map[string]interface{}); ok {
				if usage, exists := m["usageByModel"]; exists && usage != nil {
					if data, err := json.Marshal(usage); err == nil {
						tokenUsageRaw = data
					}
				}
			}
		case "final_report":
			if data, err := json.Marshal(e.Data); err == nil {
				finalReportRaw = data
			}
		case "evidence":
			if data, err := json.Marshal(e.Data); err == nil {
				evidenceItems = append(evidenceItems, data)
			}
		case "content":
			if ce, ok := e.Data.(agent.ContentEvent); ok {
				content += ce.Content
			} else if m, ok := e.Data.(map[string]interface{}); ok {
				if c, ok := m["content"].(string); ok {
					content += c
				}
			}
		case "tool_call_start":
			var id, name, arguments string
			if tcs, ok := e.Data.(agent.ToolCallStartEvent); ok {
				id, name, arguments = tcs.ID, tcs.Name, tcs.Arguments
			} else if m, ok := e.Data.(map[string]interface{}); ok {
				id, _ = m["id"].(string)
				name, _ = m["name"].(string)
				arguments, _ = m["arguments"].(string)
			}
			if id == "" {
				continue
			}
			if _, exists := toolCallsByID[id]; !exists {
				toolCallOrder = append(toolCallOrder, id)
			}
			toolCallsByID[id] = map[string]interface{}{
				"name":      name,
				"arguments": arguments,
				"running":   true,
			}
		case "tool_call_result":
			var id, name, resultContent string
			var isError bool
			if tcr, ok := e.Data.(agent.ToolCallResultEvent); ok {
				id, name, resultContent, isError = tcr.ID, tcr.Name, tcr.Content, tcr.IsError
			} else if m, ok := e.Data.(map[string]interface{}); ok {
				id, _ = m["id"].(string)
				name, _ = m["name"].(string)
				resultContent, _ = m["content"].(string)
				isError, _ = m["isError"].(bool)
			}
			if id == "" {
				continue
			}
			tc, exists := toolCallsByID[id]
			if !exists {
				tc = map[string]interface{}{"name": name}
				toolCallOrder = append(toolCallOrder, id)
			}
			tc["running"] = false
			if tc["arguments"] == nil || tc["arguments"] == "" {
				tc["arguments"] = ""
			}
			if isError {
				tc["error"] = resultContent
			} else {
				tc["response"] = map[string]interface{}{
					"content": []map[string]interface{}{{"type": "text", "text": resultContent}},
				}
			}
			toolCallsByID[id] = tc
		}
	}

	msg := SessionMessage{
		Role:        "assistant",
		Content:     content,
		TokenUsage:  tokenUsageRaw,
		FinalReport: finalReportRaw,
	}

	if len(evidenceItems) > 0 {
		if data, err := json.Marshal(evidenceItems); err == nil {
			msg.Evidence = data
		}
	}

	if len(toolCallOrder) > 0 {
		toolCallsRaw := make([]map[string]interface{}, 0, len(toolCallOrder))
		for _, id := range toolCallOrder {
			toolCallsRaw = append(toolCallsRaw, toolCallsByID[id])
		}
		if data, err := json.Marshal(toolCallsRaw); err == nil {
			msg.ToolCalls = data
		}
	}

	return msg
}
