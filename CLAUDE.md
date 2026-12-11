# CLAUDE.md

## Project Overview

**Ask O11y** is a Grafana app plugin providing AI-powered observability assistance via natural language. Users query metrics, logs, traces, and manage dashboards without writing PromQL/LogQL.

**Stack:** TypeScript/React 18 (strict) + Go 1.21+ monorepo with YAML infrastructure configs. Key technologies: Grafana plugin SDK, Tailwind CSS, MCP protocol, Kubernetes/ArgoCD deployments, Redis, Tempo, Loki, Mimir. Always run lint and tests before considering a task complete.

**Architecture:** Server-side agentic loop (Go) streams SSE to React frontend. MCP proxy aggregates multiple tool servers. RBAC enforced at tool listing and execution via `ToolAnnotations`.

## Specifications (spec-kit)

Process law lives in `.specify/memory/constitution.md`. Existing contracts live in `specs/retro/`.

- Read the one retro-spec for the module you touch. Never load the whole set.
- New feature chain: `/speckit.specify` → `clarify` → `plan` → `tasks` → `implement` → `converge`.
- `specs/retro/REVIEW.md` holds the open review queue for `ASSUMED` and `GAP` rows.
- Update a retro-spec and its `Last verified` in the same PR that changes the module.
- Gate: `node scripts/verify-retro-specs.mjs`.

## Exploration & Investigation Rules

When asked to explore a codebase or investigate an issue, limit initial exploration to 3-5 targeted file reads before proposing a plan. Do NOT do exhaustive grep/search loops. If you haven't found what you need in 5 minutes of exploration, stop and ask the user for direction.

## Commands

Always chain with `nvm use 22 &&` — shell state doesn't persist between Bash calls.

```bash
nvm use 22 && npm run server          # Start dev environment (Docker)
nvm use 22 && npm run server:full     # Multi-org dev environment
nvm use 22 && npm run build           # Full production build
nvm use 22 && npm run build:backend   # Backend only (current platform)
nvm use 22 && npm run test:ci         # Frontend unit tests
nvm use 22 && npm run lint            # Linting
nvm use 22 && npm run typecheck       # Type checking
nvm use 22 && npm run validate:openapi # OpenAPI spec validation
nvm use 22 && npm run lint:standards  # House standards gate (no bound/context/log/CSS regressions)
golangci-lint run ./pkg/...           # Go linter gate (same config as CI)
nvm use 22 && npm run review:diff     # Print the Grafana standards-review prompt for this branch
nvm use 22 && npm run review:sync     # Diff our copy of the upstream review questions
nvm use 22 && npm run validate        # Full Grafana plugin validator (build + archive + run)
nvm use 22 && npm run validate:clean  # Remove validator zip artifacts
nvm use 22 && npm run e2e             # Playwright E2E tests
go test ./pkg/...                     # Backend tests
docker compose restart grafana        # Reload after backend rebuild
```

## Quality Gates (after every code change)

1. **Build compiles** — `npm run build` (frontend) + `npm run build:backend` (Go)
2. **OpenAPI spec** — update `pkg/plugin/openapi/openapi.json` and run `validate:openapi` if routes changed
3. **Code review** — fix critical/major/medium issues
4. **Clean AI noise** — remove comments that restate code; only keep non-obvious *why* comments
5. **Tests & lint** — `npm run test:ci`, `go test ./pkg/...`, `npm run lint`, `npm run typecheck`, `npm run lint:standards`, `golangci-lint run ./pkg/...`
6. **Standards review** — run `npm run review:diff` and answer every question it prints against your diff, with a file:line citation. The Grafana catalog runs the same question list (`llmreview`); it skips silently when no LLM key is set, so CI never catches what it would have. A "yes" on a blocking question is fixed before the PR opens. Put the answer table in the PR body.
7. **Plugin validator** — run `npm run validate` before PR. It builds, archives, and runs `@grafana/plugin-validator`. Expected benign findings: `unsigned plugin` (MANIFEST.txt is produced at CI sign step), the optional sponsor-link recommendation, and the `react-19-dep-jsxRuntimeImport` finding for `@floating-ui/react` (a transitive dependency of `@grafana/ui`/`@grafana/scenes`; Grafana's own migration guide documents this pattern as a common false positive once the jsx-runtime fix is applied — see the global `react/jsx-runtime$`/`react/jsx-dev-runtime$` aliases in `webpack.config.ts`, which are verified by `scripts/validate-react19.js` to keep the literal string out of the compiled `dist/*.js` output). Any other `warning`/`error` must be fixed. Clean up with `npm run validate:clean`.

**Severity policy:** Critical = fix now. Major = fix before commit. Medium = fix before PR. Low = optional.

## Definition of Done

Feature is not done until: tests written, all tests pass, RBAC reviewed, no hardcoded colors, standards review answered.

## Architecture

**Frontend** (`src/`): functional components + hooks, thin service layer in `services/`, async/await only, no class components.

**Backend** (`pkg/`):
- `agent/` — agentic loop: LLM → tool calls → repeat (max 25 iterations)
- `plugin/` — HTTP routes, RBAC, session store, shares, rate limiting
- `mcp/` — MCP client/proxy, multi-server aggregation, health monitoring
- `rbac/` — annotation-based RBAC (`readOnlyHint`)
- `skills/` — Agent Skills registry: bundled SKILL.md skills + admin overrides; explicit/legacy-type/trigger activation, `load_skill` support

**Agentic flow:** Frontend POSTs to `/api/agent/run` → backend streams SSE (`content`, `tool_call_start`, `tool_call_result`, `done`, `error`)

## Multi-Org Constraints (CRITICAL)

SA token from `backend.GrafanaConfigFromContext()` is always Org 1 ([grafana#91844](https://github.com/grafana/grafana/issues/91844)).

- `useBuiltInMCP: true` only works for Org 1
- LLM client intentionally omits `X-Grafana-Org-Id` with SA token auth (non-Org-1 header → 401)
- **NEVER set `useBuiltInMCP: true` in `full.yaml_`** — use external `mcp-grafana` sidecar instead

## MCP Configuration

- **Built-in only**: `useBuiltInMCP: true` (Org 1 only)
- **External only**: external servers in provisioning, `useBuiltInMCP: false`
- **Combined**: both — external tools auto-prefixed `{serverid}_`

Add external servers in `provisioning/plugins/app.yaml`:
```yaml
mcpServers:
  - id: 'server-id'
    name: 'Display Name'
    url: 'http://server:8000/endpoint'
    enabled: true
    type: 'streamable-http'  # openapi | standard | sse | streamable-http
```

## Code Style

- **No `console.*`** — surface errors in UI; use Grafana SDK logger in Go (`backend/log`)
- **No hardcoded colors** — use semantic Tailwind: `bg-background`, `text-primary`, `border-weak`, etc.
- **No `any`** — use `unknown`
- **No raw errors in HTTP responses** — log server-side, return generic message to client
- **Always pass the caller's context** — an outbound HTTP request uses `http.NewRequestWithContext`. `http.NewRequest`, `http.Get` and `http.Post` are banned; `noctx` enforces this. Grafana resolves its response limit and cancellation from the request context, so a lost context loses both.
- **Bound every byte you read** — request bodies go through `http.MaxBytesReader`, response bodies through `io.LimitReader`. Never `io.ReadAll(resp.Body)` unbounded, never an unbounded `io.Copy(io.Discard, resp.Body)` drain.
- **Response bodies never reach an error or a log** — an upstream failure reports the HTTP status code only. A provider body can carry a token, a password or a full user record.
- **Log a URL as `scheme://host/path`** — use `mcp.RedactURL`. Userinfo and query parameters can hold credentials.
- **Redact transport errors before they leave** — an error returned by an HTTP round trip is passed through `mcp.RedactError` before it is returned or logged. `net/http` wraps the failure in a `*url.Error` whose message embeds the full request URL, and that URL can carry a token in the userinfo section (`https://TOKEN@host`) or a query parameter (`?api_key=...`).
- **Prefix CSS keyframe names with `ask-o11y-`** — `@keyframes` names are global even inside a CSS module. Class names in a CSS module are safe; keyframe names are not.
- **Never read the environment, the filesystem or a syscall from `pkg/`** — `os.Getenv`, `os.LookupEnv`, `os.Environ`, `os.ReadFile`, `os.Open`, `os.Stat` and `syscall.*` are rejected by the catalog code rules. Grafana settings arrive through `config.GrafanaConfigFromContext(ctx)`.
- **No `&http.Client{}` direct construction** — always use `github.com/grafana/grafana-plugin-sdk-go/backend/httpclient.New()`. When wrapping for custom headers, copy `.Timeout` from the SDK client into the wrapper. Never create a bare `&http.Client{}` as a fallback — propagate the error instead.
- Prefer `@grafana/ui` components over custom implementations
- Catch blocks must handle errors meaningfully — never swallow silently
- **Fail fast on errors** — never implement fallback/default behavior unless explicitly asked. If a dependency is missing or a call fails, surface the error immediately rather than silently degrading.

## Standards Gates

Three gates exist because one class of defect reached the Grafana catalog review at 0.3.27 and the CI of the time caught none of it:

- `npm run lint:standards` — `scripts/check-standards.mjs`. Fails on a bare `http.NewRequest`, an unbounded body read, a raw URL or a response body in a log line or error string, an unredacted transport error (`unredacted-transport-error`), and an unprefixed `@keyframes` name. The rules are narrow on purpose: each one maps to a finding that already escaped once. Escape hatch: `standards:ignore <reason>` on the same line, so every exemption shows in review. The URL rule scans every log level, and it is a tripwire: the review question `url-in-error` is the backstop.
- `golangci-lint run ./pkg/...` — config in `.golangci.yml` (govet, ineffassign, unused, noctx, nolintlint). `staticcheck` is absent on purpose: its SA1019 deprecation reports fire on the multi-org SDK APIs that the Multi-Org Constraints section requires.
- `npm run review:diff` — the standards review, Quality Gates step 6. The question list is `.github/llm-review-questions.json`, a copy of the upstream `llmreview` list plus our own rules. `npm run review:sync` reports upstream drift.

When Grafana reports a finding, add a rule or a documented exception in the same PR. A finding that returns twice means a gate is missing, not that the reviewer was strict.

## OpenAPI Spec

Spec at `pkg/plugin/openapi/openapi.json` — update when adding/modifying routes. Always run `validate:openapi` after changes. Commit spec and code changes together.

## Testing

- Unit tests: Jest + React Testing Library in `src/` (`*.test.{ts,tsx}`), use `data-testid` from `src/components/testIds.ts`
- E2E tests: Playwright, `data-testid` selectors, mock externals with `page.route`, 3–5 tests per file
- Test RBAC with Admin, Editor, Viewer roles

## Commit Format (CI-enforced)

`type(scope): description` — lowercase, imperative, no period.

**Types:** feat, fix, docs, style, refactor, perf, test, build, ci, chore, revert

**Scopes:** chat, mcp, session, config, rbac, oauth, share, viz, backend, ui, frontend, deps, release, ci, main

## Configuration Files

- `provisioning/plugins/app.yaml` — single-org config
- `provisioning/plugins/full.yaml_` — multi-org (trailing `_` prevents auto-load; `server:full` swaps it in)
- `docker-compose.yaml` / `docker-compose-full.yaml` — dev environments
- `mcpo/config.json` — external MCP proxy (mcpo) server config
- `.config/` — DO NOT EDIT (scaffolded by `@grafana/create-plugin`)

## Documentation Conventions

When writing documentation or adding content to files, carefully distinguish between developer-facing files (CLAUDE.md, CONTRIBUTING.md) and user-facing files (README.md). Ask if unsure which file is appropriate.

## Code Review Guidelines

When asked for a code review or security review, produce concrete findings with file paths and line numbers. Never respond with only a git status or general statements. If no issues are found, explicitly state that with evidence of what was checked.

---

## Architecture Index

### Module Map

**Backend (`pkg/`)**
| Package | Key files | Purpose |
|---|---|---|
| `pkg/` | `main.go` | Plugin binary entry; registers Plugin with Grafana SDK |
| `pkg/plugin/` | `plugin.go` | Plugin struct, `registerRoutes()`, health check, instance init/dispose |
| | `config.go` | `PluginSettings` struct, settings + secure settings parsing |
| | `sessionstore.go` / `sessionstore_redis.go` | `SessionStoreInterface` — in-memory + Redis impls |
| | `runstore.go` / `runstore_redis.go` | Agent run state persistence (active SSE runs) |
| | `shares.go` / `shares_redis.go` | Shareable session links |
| | `ratelimit.go` | `RateLimiter` interface — `InMemoryRateLimiter` + `RedisRateLimiter` (per-user token bucket) |
| | `prompts.go` / `prompt_defaults.go` | System prompt assembly, `/api/prompt-defaults` handler |
| | `openapi/openapi.go` | OpenAPI spec serving + validation |
| `pkg/agent/` | `loop.go` | Main agentic loop, SSE event streaming (max 25 iterations); internal `load_skill` tool dispatch |
| | `llm_client.go` | LLM API client (proxied via grafana-llm-app) |
| | `tools.go` | Tool dispatch to MCP proxy, RBAC check |
| | `context_window.go` | Message history truncation to fit LLM context window |
| | `types.go` | `Message`, `ToolCall`, SSE event types |
| `pkg/mcp/` | `proxy.go` | `Proxy` — aggregates multiple `Client` instances, routes tool calls |
| | `client.go` | MCP protocol HTTP client (`mcp/list-tools`, `mcp/call-tool`) |
| | `health.go` | `HealthMonitor` — polls server health on interval |
| | `types.go` | `ServerConfig`, `Tool`, `ToolAnnotations` |
| `pkg/rbac/` | `rbac.go` | `IsReadOnlyTool()`, `CanAccessTool()`, `FilterToolsByRole()` — Viewer = readOnly tools only |
| `pkg/skills/` | `skill.go` | SKILL.md parse/validate (Agent Skills spec: frontmatter, triggers, templates) |
| | `registry.go` | Bundled skills (`go:embed bundled/`) + admin entries from jsonData (overrides, custom, disable) |
| | `selection.go` | `Resolve()` — explicit + legacy-type + trigger activation; model/iteration preferences |

**Frontend (`src/`)**
| Path | Purpose |
|---|---|
| `src/module.tsx` | Grafana plugin entry; registers App + config page |
| `src/components/App/` | Root app router |
| `src/components/AppConfig/` | Plugin settings UI (MCP servers, LLM config) |
| `src/components/AppLoader/` | Auth/config gate before rendering |
| `src/components/Chat/` | Main chat interface — sub-components, hooks, utils, scenes |
| `src/components/Chat/components/` | SessionSidebar, PromptEditor, QuickSuggestions, SidePanel, WelcomeMessage |
| `src/components/Chat/utils/` | PromQL parser, Grafana link parser, query analyzer, viz datasource resolver |
| `src/components/Chat/scenes/` | Grafana Scenes integration for inline visualizations |
| `src/components/MCPStatus/` | MCP server health status display |
| `src/services/agentClient.ts` | POST `/api/agent/run`, consume SSE stream |
| `src/services/backendMCPClient.ts` | MCP tools + servers endpoints |
| `src/services/backendSessionClient.ts` | Session CRUD |
| `src/services/sessionShare.ts` | Share link create/delete/get |
| `src/hooks/` | `usePluginJsonData`, `useAlertInvestigation`, `useSessionUrl` |
| `src/utils/` | Routing helpers, RBAC utils |
| `src/components/testIds.ts` | All `data-testid` constants (use for tests) |

### Dependency Graph (internal Go packages)

```
plugin ──► agent ──► mcp
plugin ──► rbac  ──► mcp
agent  ──► mcp
plugin ──► skills
```

Frontend `src/services/` → HTTP → backend `pkg/plugin/`

### API Surface

All routes are under: `/api/plugins/consensys-asko11y-app/resources/`  
Registered in [pkg/plugin/plugin.go:339](pkg/plugin/plugin.go#L339)

| Endpoint | Handler | Purpose |
|---|---|---|
| `GET /health` | `handleHealth` | Health check |
| `GET /openapi.json` | `handleOpenAPISpec` | OpenAPI spec |
| `* /mcp` | `handleMCP` | MCP protocol passthrough (built-in) |
| `GET /api/mcp/tools` | `handleMCPTools` | List tools (RBAC-filtered by role) |
| `POST /api/mcp/call-tool` | `handleMCPCallTool` | Execute tool (RBAC-enforced) |
| `GET /api/mcp/servers` | `handleMCPServers` | List MCP servers + health status |
| `POST /api/agent/run` | `handleAgentRun` | Start agent run → SSE stream |
| `GET/DELETE /api/agent/runs/{id}` | `handleAgentRuns` | Get or cancel a run |
| `GET /api/prompt-defaults` | `handlePromptDefaults` | Default system prompt + skill user-prompt templates |
| `GET /api/skills` | `handleSkills` | Skill metadata listing (`?include=content` = Admin, SKILL.md sources) |
| `GET,POST /api/sessions` | `handleSessionsRoot` | List / create sessions |
| `GET,PUT,DELETE /api/sessions/{id}` | `handleSessionRouter` | Session CRUD |
| `GET /api/sessions/current` | `handleSessionCurrent` | Get active session |
| `POST /api/sessions/share` | `handleCreateShare` | Create share link (rate-limited) |
| `DELETE /api/sessions/share/{id}` | `handleDeleteShare` | Delete share link |
| `GET /api/sessions/shared/{id}` | `handleGetSharedSession` | Load a shared session |

### Data Flow

```
User input
  → src/components/Chat/components/ChatInput (slash command menu: /skill)
  → src/components/Chat/hooks/useChat.ts     parseSlashSkill → skills[] in request
  → src/services/agentClient.ts             POST /api/agent/run (message, type?, skills?)
  → pkg/plugin/plugin.go handleAgentRun
       → pkg/plugin/ratelimit.go             CheckLimit(userID)
       → pkg/skills/selection.go             Resolve skills: explicit ∪ legacy type ∪ triggers
       → pkg/plugin/prompts.go               assemble system prompt (base + active skill bodies + catalog)
       → pkg/agent/loop.go                   RunAgentLoop() — emits run_started (skills) first
           → pkg/agent/llm_client.go         stream from LLM (grafana-llm-app proxy)
           → pkg/agent/loop.go               load_skill → pkg/skills registry (internal, bypasses MCP)
           → pkg/agent/tools.go              dispatch tool call
               → pkg/rbac/rbac.go            CanAccessTool(role, tool)
               → pkg/mcp/proxy.go            route to correct MCP server client
                   → pkg/mcp/client.go       HTTP POST mcp/call-tool
                       → Grafana APIs (Mimir/Loki/Tempo/Pyroscope/CloudWatch) or built-in MCP
           → SSE events: run_started | content | tool_call_start | tool_call_result | done | error
  → Chat component renders streaming response + inline visualizations + skill chips
```

### Test Locations

| Scope | Files | Command |
|---|---|---|
| All Go | `pkg/**/*_test.go` | `go test ./pkg/...` |
| Agent | `pkg/agent/*_test.go` | `go test ./pkg/agent/...` |
| MCP proxy | `pkg/mcp/proxy_test.go` | `go test ./pkg/mcp/...` |
| Plugin/routes | `pkg/plugin/*_test.go`, `*_redis_test.go` | `go test ./pkg/plugin/...` |
| RBAC | `pkg/rbac/rbac_test.go` | `go test ./pkg/rbac/...` |
| Frontend unit | `src/**/*.test.{ts,tsx}` | `nvm use 22 && npm run test:ci` |
| E2E Playwright | `tests/*.spec.ts` | `nvm use 22 && npm run e2e` |

E2E specs: `chat`, `sessionManagement`, `sessionSharing`, `appConfig`, `mcpAdvancedOptions`, `combinedMCP`, `errorHandling`, `sidePanel`, `skills`

### Known Gotchas

1. **SA token always Org 1** — `backend.GrafanaConfigFromContext()` SA token is Org 1 only; `X-Grafana-Org-Id` with SA auth → 401. Never `useBuiltInMCP: true` in `full.yaml_`.
2. **External tool name prefix** — tools from external MCP servers are auto-prefixed `{serverid}_`.
3. **RBAC enforcement** — Viewers only access `readOnlyHint: true` tools; enforced in `pkg/rbac/rbac.go`, applied in `handleMCPTools` + `handleMCPCallTool`.
4. **Rate limiter** — `InMemoryRateLimiter` (single instance) vs `RedisRateLimiter` (HA). Selected at init based on Redis availability (`pkg/plugin/ratelimit.go`).
5. **Context window management** — `pkg/agent/context_window.go` truncates message history when approaching LLM limits.
6. **No bare `http.Client{}`** — always `httpclient.New()` from Grafana SDK; copy `.Timeout` into any wrapper. Never use `&http.Client{}` as fallback — propagate the error.
7. **SSE stream termination** — `done` event ends the stream; `error` event must be surfaced to user (never swallowed).
8. **Session vs Run** — a `Session` is a persistent conversation (stored in Redis); a `Run` is one agent execution within a session (streamed via SSE, also Redis-persisted).
9. **Skills activation** — `?type=investigation` and the POST body `type` field are legacy-compatible (mapped to skills in `pkg/skills/selection.go`); a disabled mapped skill never breaks the deep link — the run falls back to heuristics. `load_skill` is an internal agent tool that bypasses MCP and RBAC by design (read-only instruction content). Hidden skills are excluded from `GET /api/skills` for non-admin callers; `?include=content` (Admin) lists everything for the editor. `?skill=` deep links activate via a one-shot ref in `useChat` (independent of the slash-command catalog); retry reuses the turn's stored skill.
