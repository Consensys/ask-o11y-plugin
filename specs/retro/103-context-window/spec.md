# Retro-Spec: Context Window and Evidence Artifacts

**Capability ID**: `103-context-window`

**Status**: Retrospective

**Last verified**: `301a09b` (working tree)

**Owner**: Ask O11y maintainers

**Module**: `pkg/agent`

---
## Purpose
The agent fits a long investigation into the model context window. Large tool results are stored out of band as run-scoped artifacts and replaced by a bounded preview the model can re-read by id; when the history still exceeds the prompt budget, the oldest messages are dropped. Nothing is silently truncated into an unusable summary.

## Actors and RBAC
| Capability | Admin | Editor | Viewer | Evidence |
|---|---|---|---|---|
| Use the default context limits | yes | yes | yes | `pkg/agent/context_window.go:33` |
| Override `maxTotalTokens` and `recentMessageCount` in plugin settings | yes | no | no | `pkg/plugin/plugin.go:101` |
| Set the artifact budgets | no | no | no | constants only — `pkg/agent/artifact.go:27` |
No role sees different context rules. The limits are plugin-wide. `VERIFIED` — `pkg/agent/context_window.go:33`
## Contract
### HTTP endpoints
| Method | Path | Handler | Evidence |
|---|---|---|---|
| POST | `/api/agent/run` | `handleAgentRun` (passes the limits into the loop) | `pkg/plugin/plugin.go:1217` |
The limits arrive through the run request only. `VERIFIED` — `pkg/plugin/plugin.go:1217`
### SSE events
| Event | Payload fields | Evidence |
|---|---|---|
| none | storing an artifact and dropping history are silent; the tool result itself carries the artifact id | `pkg/agent/loop.go:688` |
### Configuration keys
| Key | Location | Default | Evidence |
|---|---|---|---|
| `maxTotalTokens` | plugin jsonData | 64000 | `pkg/plugin/plugin.go:101` |
| `recentMessageCount` | plugin jsonData | 10 | `pkg/plugin/plugin.go:292` |
| artifact threshold | constant | 4000 tokens | `pkg/agent/artifact.go:27` |
| artifact preview | constant | 2000 tokens | `pkg/agent/artifact.go:32` |
| `read_artifact` cap | constant | 4000 tokens (ceiling 8000) | `pkg/agent/read_artifact.go:24` |
| `read_artifact` jq timeout | variable | 2 s | `pkg/agent/read_artifact.go:36` |
| `read_artifact` items counted past the cap | constant | 50000 | `pkg/agent/read_artifact.go:30` |
| artifact store budget | constant | 64 MiB per run, 16 MiB per artifact | `pkg/agent/artifact.go:20` |
### MCP tool names
| Tool | Read-only | Evidence |
|---|---|---|
| `read_artifact` (internal, never an MCP tool) | yes | `pkg/agent/read_artifact.go:19` |
| any MCP tool whose result is at or above the artifact threshold | n/a — the result is stored and previewed | `pkg/agent/artifact.go:167` |
## Behaviour Rules
1. The window is the system prompt and the last `recentMessageCount` messages. `VERIFIED` — `pkg/agent/context_window.go:115`
2. The recent count falls back to 10 in settings, and to 15 inside `BuildContextWindow`. `VERIFIED` — `pkg/plugin/plugin.go:292`, `pkg/agent/context_window.go:16`
3. No conversation summary is prepended; the window holds only the system prompt and the recent messages. `VERIFIED` — `pkg/agent/context_window.go:115`
4. Empty assistant messages with no tool calls are dropped. `VERIFIED` — `pkg/agent/context_window.go:134`
5. Trimming runs on every iteration before the LLM call. `VERIFIED` — `pkg/agent/loop.go:314`
6. Trimming triggers only when the estimate exceeds the prompt budget. `VERIFIED` — `pkg/agent/context_window.go:151`
7. The estimate counts message content, tool-call arguments, tool-call ids, and tool definitions. `VERIFIED` — `pkg/agent/context_window.go:97`
8. The estimate uses 4 characters per token for prose and 2.5 for structured content. `VERIFIED` — `pkg/agent/context_window.go:68`
9. Content is structured when fewer than 55% of its runes are letters. `VERIFIED` — `pkg/agent/context_window.go:83`
10. A tool result at or above 4000 tokens is stored as an artifact and replaced by a bounded preview. `VERIFIED` — `pkg/agent/artifact.go:168`
11. The preview is at most 2000 tokens. `VERIFIED` — `pkg/agent/artifact.go:32`
12. The replacement text names the artifact id and the row count, marks the payload as a preview, and tells the model to call `read_artifact` instead of re-running the query. `VERIFIED` — `pkg/agent/artifact.go:186`
13. A JSON array previews by elements; a JSON object previews its largest top-level array and names that field. `VERIFIED` — `pkg/agent/artifact.go:196`, `pkg/agent/artifact.go:241`
14. Error results are never stored; their wording survives verbatim. `VERIFIED` — `pkg/agent/artifact.go:168`
15. A `read_artifact` result is never stored again, so a paged read delivers the slice the model asked for. `VERIFIED` — `pkg/agent/artifact.go:168`
16. `read_artifact` returns at most 4000 tokens by default. `VERIFIED` — `pkg/agent/read_artifact.go:24`
17. `read_artifact` runs a full jq program with `gojq` (`select`, `map`, `group_by`, `sort_by`, regex, arithmetic). No environment, module loader or input iterator is configured, so `$ENV` is empty and `env`, `input` and `import` fail. Evaluation stops after 2 s. `VERIFIED` — `pkg/agent/read_artifact.go:117`, `pkg/agent/read_artifact.go:36`
18. The artifact store is run-scoped, budgets 64 MiB, rejects a single artifact over 16 MiB, and purges oldest-first. `VERIFIED` — `pkg/agent/artifact.go:63`, `pkg/agent/artifact.go:130`
19. The store is created once per run, beside the tool runtime. `VERIFIED` — `pkg/agent/loop.go:194`
20. When the estimate still exceeds the budget, the oldest non-system messages are dropped until it fits. `VERIFIED` — `pkg/agent/context_window.go:151`
21. The retained tail never begins on an orphan `tool` message. `VERIFIED` — `pkg/agent/context_window.go:171`
22. A dropped-history run gets one truncation notice after the system prompt. `VERIFIED` — `pkg/agent/context_window.go:195`
23. The notice is not duplicated because detection uses the marker prefix. `VERIFIED` — `pkg/agent/context_window.go:207`
24. The system prompt is never dropped. `VERIFIED` — `pkg/agent/context_window.go:195`
25. The runtime clamps `maxTotalTokens` above 1,000,000 down to 1,000,000, and treats a non-positive value as 64000. `VERIFIED` — `pkg/agent/context_window.go:230` (`clampMaxTotalTokens`)
26. A too-large `read_artifact` error outlines the artifact up to three object levels deep (at most 8 keys per object and 400 characters), with the token size of large strings. `VERIFIED` — `pkg/agent/read_artifact.go:210`
## Invariants
- The system prompt is always the first message when trimming returns. `VERIFIED` — `pkg/agent/context_window.go:195`
- A retained tail never begins with an orphan `tool` message. `VERIFIED` — `pkg/agent/context_window.go:171`
- Trimming is idempotent across iterations. `VERIFIED` — `pkg/agent/context_window.go:207`
- Error text from a transport failure is never paraphrased. `VERIFIED` — `pkg/agent/loop.go:250`
- An artifact keeps its id for the life of the run, and the preview cites it. `VERIFIED` — `pkg/agent/artifact.go:186`
## Failure Modes
| Condition | User-visible result | Evidence |
|---|---|---|
| One tool result is huge | the result is stored as an artifact; the model sees a bounded preview and an id | `pkg/agent/artifact.go:186` |
| The result is too large for one artifact (over 16 MiB) | no artifact; the bounded preview plus a truncation notice | `pkg/agent/artifact.go:77` |
| Context still over budget after the window is assembled | oldest messages are dropped, one notice is added | `pkg/agent/context_window.go:151` |
| `read_artifact` names an unknown artifact | a tool error naming the missing id | `pkg/agent/read_artifact.go:49` |
| `read_artifact` output would exceed its cap | the output is cut at 4000 tokens with a notice | `pkg/agent/read_artifact.go:145` |
| `read_artifact` jq program is invalid, fails, or times out before any output | a tool error with the jq error text | `pkg/agent/read_artifact.go:94` |
| `read_artifact` jq program fails after some output | the output is kept, with an error notice | `pkg/agent/read_artifact.go:145` |
## Data and Persistence
| Store | Key or table | TTL | Fallback | Evidence |
|---|---|---|---|---|
| Message history | in-memory slice per run | run lifetime | none | `pkg/agent/loop.go:183` |
| Artifact store | in-memory `aN` map per run | run lifetime | none | `pkg/agent/artifact.go:63` |
| Artifact budget | 64 MiB, purged oldest-first | run lifetime | none | `pkg/agent/artifact.go:130` |
| Token usage | `usageByModel` | run lifetime | effective model | `pkg/plugin/plugin.go:1327` |
## Observability
| Signal | Name | Where | Evidence |
|---|---|---|---|
| Log field | `iteration`, `messageCount`, `toolCount` | plugin logger, debug | `pkg/agent/loop.go:319` |
| Log field | artifact store overflow, with tool and bytes | plugin logger, debug | `pkg/agent/artifact.go:170` |
| Metric | `asko11y_agent_user_tokens_total`, label `model` | Prometheus scrape | `pkg/plugin/metrics.go:19` |
| Metric | none for artifact reads or preview tokens | — | `GAP` |
## Evidence Index
- `pkg/agent/context_window.go:33` — `withDefaults`
- `pkg/agent/context_window.go:68` — `EstimateTokens`
- `pkg/agent/context_window.go:97` — `estimateMessagesTokens`
- `pkg/agent/context_window.go:115` — `BuildContextWindow`
- `pkg/agent/context_window.go:151` — `TrimMessagesToTokenLimit`
- `pkg/agent/context_window.go:230` — `clampMaxTotalTokens`
- `pkg/agent/artifact.go:63` — `NewArtifactStore`
- `pkg/agent/artifact.go:77` — `ArtifactStore.Put`
- `pkg/agent/artifact.go:167` — `ingestToolResult`
- `pkg/agent/artifact.go:196` — `previewArtifact`
- `pkg/agent/read_artifact.go:49` — `executeReadArtifact`
- `pkg/agent/read_artifact.go:210` — `artifactShapeHint`
- `pkg/agent/context_window_test.go` — `TestBuildContextWindow`, `TestTrimMessagesToTokenLimit_DropsOldMessages`, `TestTrimMessagesToTokenLimit_TruncationNoticeIsIdempotent`, `TestEstimateTokens`, `TestContextLimitsWithDefaults`
- `pkg/agent/artifact_test.go` — `TestArtifactStorePutGetPurge`, `TestArtifactStorePurgesOldestFirst`, `TestArtifactStoreRejectsOversizedArtifact`, `TestLargeToolResultBecomesArtifact`, `TestErrorResultsAreNotArtifacts`, `TestReadArtifactResultsAreNotReingested`, `TestObjectEnvelopePreviewsItsLargestArray`
- `pkg/agent/read_artifact_test.go` — `TestReadArtifactPaths`, `TestReadArtifactFullJQ`, `TestReadArtifactJQBounds`, `TestReadArtifactTooLarge`, `TestReadArtifact_TooLargeOutlinesNestedFields`, `TestArtifactShapeHintBounds`
## Known Gaps
- The prompt-token saving from artifacts is estimated (30–50%) and has not been measured on a fixed prompt set.
- Preview heuristics (largest top-level array) are best effort; an envelope whose rows sit deeper than one level still previews as one line.
- Artifacts have no user-visible surface: the model can read them, the UI cannot.
- The artifact store has no concurrency load test beyond the unit tests.
