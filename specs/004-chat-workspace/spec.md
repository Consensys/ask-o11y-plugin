# Feature Specification: Chat workspace and Grafana handoff

**Feature Branch**: `004-chat-workspace`

**Created**: 2026-12-01

**Status**: Draft

**Input**: User description: "Rework the chat surface from the ground up. After the settings rework, the chat is where Ask O11y still feels far less natural than Grafana Assistant: the session view, the answer rendering, and how Grafana hands work to it."

**Supersedes**: PR 281 (`feat/chat-surface`).

## Context

Ask O11y today renders the chat on one app page. `Chat.tsx` holds a docked session sidebar and a `SplitLayout` whose second pane embeds a Grafana page (`SidePanel`). Tool work renders as one collapsible "Tool Execution" card per message; quick suggestions exist only in the empty state; the session list is flat; the composer is a plain textarea plus `/skill` commands and a model selector. `FinalReportCard` is terminal.

Grafana Assistant's advantage is not raw capability. It is that a conversation accumulates evidence in a persistent pane, that the conversation list is organised, and that a user can start from the panel they are looking at. The last of those needs a core slot that Grafana allowlists to its own apps, so it cannot be copied exactly. (Checked 2026-12-01: `PERMITTED_EXTENSION_SIDEBAR_PLUGINS` in core `ExtensionSidebarProvider.tsx:62-72`; the top-bar action filters on `SETUPGUIDE_APP_ID`. Only the command palette, the dashboard panel menu and the Explore toolbar are open to a third-party plugin, and all three add a link, not a panel.)

## Goals

- A conversation can hold more than a transcript: the report, the panels and the evidence stay visible beside it.
- A session can be found and organised: grouped list, pin, rename, archive.
- An answer reads as work done, not a collapsed tool log: step chips, follow-up suggestions, copy.
- A user can start a conversation from the thing they are looking at, with its context attached.
- Every change is reachable without the core chrome that does not exist for third-party apps.

## Non-Goals

- A top-bar pill or an extension-sidebar panel. Blocked by the core allowlist.
- Pages, watchers, Slack/Teams, a public API, usage analytics. Separate products.
- Replacing the settings surface. It shipped in `003-settings-surface`.
- A canvas that renders arbitrary HTML. The three existing renderers are the only panel types.

## Anti-Goals

- **No second chat surface.** One workspace; the handoff opens it, it does not duplicate it.
- **No silent context.** A conversation started from a panel shows what was attached, as chips.
- **No layout that hides the transcript.** The canvas may collapse; the chat never does.

## Constraints

- Long-running run rendering stays as it is: SSE events, `tool_call_result`, approvals.
- The chat must keep working at 375px with no horizontal scroll.
- No new runtime dependency. No change to the run API shape beyond optional context fields.
- The session store keeps its current TTL and per-org scoping.
- Grafana 13 is the floor (`grafanaDependency >=13.0.0`).

## Approaches Considered

### A — Polish the page (rejected)

Improve the list, the answer chrome and the composer in place, no canvas, no handoff.

- Cheapest. Fixes how an answer reads.
- Leaves the reason a session feels worse than Assistant: evidence cannot accumulate, and work never starts from a panel.

### B — Workspace plus context handoff (chosen)

The app page becomes a workspace: session rail, chat column, canvas column. The canvas derives from the session's own messages (report, panels, citations), so v1 needs no new backend. Grafana entry points open the workspace with a context payload rendered as chips.

- Fixes the visible gap without inventing a new backend store.
- The canvas is derived, so it cannot drift from the transcript.
- The handoff is a link plus a payload, which is all the open extension points allow.

### C — B plus a window that follows you (deferred)

All of B, plus a Document Picture-in-Picture window so the chat stays visible beside a dashboard.

- Closest to Assistant's docked sidebar.
- Chromium only, and a second render target for the same surface. Deferred until B has shipped and the surface is stable.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The report and the panels stay beside the conversation (Priority: P1)

A user asks for an investigation. The answer streams in the chat column. The canvas shows the final report, the panels the agent rendered, and the evidence citations. A follow-up keeps them in place instead of replacing the transcript.

**Why this priority**: This is the gap the recon ranked first.

**Independent Test**: Run a session whose final report and one graph panel exist. Assert both are in the canvas, that the canvas survives a follow-up message, and that collapsing the canvas widens the chat without unmounting it.

**Acceptance Scenarios**:

1. **Given** a session with a final report, **When** the run completes, **Then** the canvas shows the report and the chat shows the answer.
2. **Given** a canvas item, **When** the user collapses the canvas, **Then** the chat takes the width and the item is still there when the canvas reopens.
3. **Given** a narrow viewport, **When** the canvas is opened, **Then** it overlays the chat as a drawer and the chat never scrolls horizontally.

### User Story 2 - The user finds an old conversation (Priority: P1)

The session rail groups conversations, and the user pins the one they return to, renames it, or archives it out of the way.

**Independent Test**: With sessions of different ages and states, assert the grouping, that pin and rename persist across reload, and that an archived session leaves the active list.

**Acceptance Scenarios**:

1. **Given** sessions from today and last month, **When** the rail opens, **Then** they appear under their group headers.
2. **Given** a pinned session, **When** the page reloads, **Then** it is still pinned and still at the top of its group.
3. **Given** an archived session, **When** the rail opens, **Then** it is absent from the default list.

### User Story 3 - An answer reads as work (Priority: P2)

The user sees what the agent did as chips ("Searched Loki", "Queried Prometheus"), with the raw calls one click away, and suggestions for the next question under the answer.

**Independent Test**: Render an answer with three tool calls and assert three chips, that the raw call opens, and that a suggestion fills the composer without sending.

### User Story 4 - The composer states intent and effort (Priority: P2)

The user picks a mode (Chat, Investigate, Dashboard, Learn) and an effort (Fast, Deep) before sending, and can attach context with `@`.

**Independent Test**: Pick each mode and assert the run request carries the matching skill or type; pick an effort and assert the model slot; attach a dashboard and assert the chip and the payload.

### User Story 5 - Work starts from the panel in front of the user (Priority: P3)

From a dashboard panel menu or the Explore toolbar, "Ask O11y about this panel" opens the workspace with a context message and chips naming the dashboard, panel and time range.

**Independent Test**: From a panel, trigger the action; assert the workspace opens, the chips name the panel and time range, and the run request includes them.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-1** The app page renders three areas: session rail, chat column, canvas column. The rail and the canvas collapse; the chat does not.
- **FR-2** The canvas derives from the session's messages: the final report, rendered panels (graph, logs, traces), and citations. It holds no separate copy that can drift.
- **FR-3** A follow-up message does not clear the canvas.
- **FR-4** Below 768px the canvas and the rail open as drawers over the chat, and the page has no horizontal scroll at 375px.
- **FR-5** The session list groups conversations (Pinned, Today, Previous 7 days, Older) and supports pin, rename and archive.
- **FR-6** Pin, rename and archive persist in the session store and survive a reload.
- **FR-7** An answer renders step chips for its tool calls, with the raw call expandable, and follow-up suggestions below it that fill the composer without sending.
- **FR-8** The composer offers a mode (Chat, Investigate, Dashboard, Learn) and an effort (Fast, Deep). The mode maps to the existing skill activation; the effort maps to the existing `base`/`large` model slots.
- **FR-9** The composer offers `@` context picker buckets (Data sources, Dashboards, Labels) and renders each attachment as a removable chip above the input.
- **FR-10** The workspace can be opened with a context payload (dashboard UID, panel ID, time range, queries, source) that renders as chips and is included in the first run request.
- **FR-11** The dashboard panel menu and the Explore toolbar each register one link that opens the workspace with that payload; the command palette registers the same entry.
- **FR-12** Existing behaviour survives: SSE streaming, approvals, share links, the embedded page panel, kiosk mode, and every `data-testid` that still has a consumer.

### Key Entities

- **Workspace**: the app page. Session rail, chat column, canvas column.
- **Canvas item**: one derived artefact (report, panel, citation list) with a stable key from its message.
- **Context attachment**: a typed reference (datasource, dashboard, label, panel) with a display label.
- **Session state**: pinned, archived, renamed.

## Success Criteria *(mandatory)*

- **SC-1** The canvas shows a final report and a rendered panel for a session that has them, and survives a follow-up.
- **SC-2** Pin, rename and archive survive a reload.
- **SC-3** A 375px viewport has no horizontal scroll in the workspace, the rail drawer and the canvas drawer.
- **SC-4** A panel handoff produces a first run request that names the dashboard, panel and time range.
- **SC-5** `npm run typecheck`, `npx jest src/components/Chat`, `npm run lint:standards`, `go build ./...`, `go test ./pkg/... -count=1` exit 0.
- **SC-6** No new runtime dependency; `plugin.json` gains only the three link registrations.

## Assumptions

- The run API already accepts a first user message and a skill selection; the handoff needs a payload and client plumbing, not a new endpoint.
- Session pin/archive/rename need three new fields in the session metadata and one update endpoint.
- The existing `GraphRenderer`, `LogsRenderer`, `TracesRenderer` and `FinalReportCard` can be reused inside the canvas unchanged.
- The extension points stay open for a third-party plugin: `grafana/dashboard/panel/menu`, `grafana/explore/toolbar/action`, `grafana/commandpalette/action`.

## Contract Changes

- Session metadata gains `pinned`, `archived` and a rename-safe `title` update. The session update endpoint gains those fields.
- `plugin.json` gains three `ADDED_LINKS` entries. No new include, no new route beyond the existing app page.

## Out of Scope

- The pop-out window (approach C), until B ships.
- Canvas artefacts that are not derived from a message.
- Any change to the agent loop or the artifact store.
