# Chat Workspace and Handoff Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the chat page into a workspace with an evidence canvas, an organised session rail, answer chrome, a mode/effort composer, and a context handoff from dashboards and Explore.

**Architecture:** One app page with three flex columns: session rail, chat, evidence pane. The evidence pane derives its items from the session's own messages, so no new store exists. The pane's second tab keeps the embedded Grafana page. Session pin, rename and archive extend the existing `PUT /api/sessions/{id}`. The handoff registers three extension links that open the app page with a context payload in the query string.

**Tech Stack:** React 18, TypeScript, `@grafana/ui` 13.1, `@grafana/scenes` (page tab only), Go plugin, Redis/in-memory session store, Jest, Playwright.

**Spec:** `specs/004-chat-workspace/spec.md`

**Base:** `main` after PR 281 closes (281 is superseded; its two commits are not reused).

## Global Constraints

- No new runtime dependency.
- One chat surface. The handoff opens the existing app page; it does not add a second one.
- The chat column never unmounts when the rail or the evidence pane collapses.
- Below 768px both side areas are drawers over the chat, and 375px has no horizontal scroll.
- Every existing SSE, approval, share, kiosk and page-panel behaviour survives.
- Gates after every task: `npm run typecheck`, `npm run lint:standards`. Before a Go commit also `go build ./...` and `go test ./pkg/... -count=1`.

## Review Focus

Failure modes the spec implies but no single requirement names. Each gets a test in its task.

1. **The canvas must not duplicate the transcript.** A follow-up adds a message; the canvas must not grow a second copy of the same report. (Task 5)
2. **A collapsed pane must not lose scroll or state.** Collapsing and reopening the evidence pane keeps the transcript and the canvas selection. (Task 4)
3. **Pin and archive must survive a reload and a session switch.** (Task 3)
4. **The handoff must not open a blank chat.** If the payload fails to parse, the workspace opens normally with one visible warning, not an empty error page. (Task 8)
5. **Under 768px the drawers must not trap focus or the scroll.** (Task 4)

---

### Task 1: Session pinned and archived in the store and the API

**Files:**
- Modify: `pkg/plugin/sessionstore.go:61-77` (`SessionMetadata`, `SessionUpdate`), `:224` (`UpdateSession`)
- Modify: `pkg/plugin/sessionstore_redis.go:339` (`UpdateSession`)
- Modify: `pkg/plugin/plugin.go:2738-2790` (router already passes `SessionUpdate`; no method change)
- Test: `pkg/plugin/sessionstore_test.go`, `pkg/plugin/plugin_test.go`

**Interfaces:**
- Produces: `SessionMetadata.Pinned bool` and `.Archived bool` (JSON `pinned`, `archived`); `SessionUpdate.Pinned *bool`, `Archived *bool`, and the existing `Title *string`.

- [ ] **Step 1: Write the failing store test**

```go
func TestSessionStore_PinAndArchive(t *testing.T) {
    // create a session, then:
    pinned := true
    if err := store.UpdateSession(id, user, org, SessionUpdate{Pinned: &pinned}); err != nil { t.Fatal(err) }
    got, _ := store.GetSession(id, user, org)
    if !got.Metadata.Pinned { t.Fatal("pinned not persisted") }
    archived := true
    _ = store.UpdateSession(id, user, org, SessionUpdate{Archived: &archived})
    listed, _ := store.ListSessions(user, org)
    if !listed[0].Archived { t.Fatal("archived not listed") }
}
```

- [ ] **Step 2: Run it and confirm it fails to compile on the missing fields**

Run: `go test ./pkg/plugin -run TestSessionStore_PinAndArchive`
Expected: FAIL — `unknown field Pinned`.

- [ ] **Step 3: Add the fields and persist them in both stores**

Both `UpdateSession` implementations must treat a nil pointer as "leave unchanged". The memory store keeps them on its record; the Redis store writes them into the session hash beside `title`.

- [ ] **Step 4: Add the handler test**

`PUT /api/sessions/{id}` with `{"pinned":true}` returns `{"success":true}` and a later `GET` returns `pinned:true`. This path already exists; the test pins it.

- [ ] **Step 5: Run both tests, then the package**

Run: `go test ./pkg/plugin -run 'TestSessionStore_PinAndArchive|TestHandleSessionUpdate'`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add pkg/plugin
git commit -m "feat(session): persist pinned and archived session flags"
```

---

### Task 2: Session client and manager

**Files:**
- Modify: `src/services/backendSessionClient.ts:13-21` (`SessionMetadata`), add `updateSession`
- Modify: `src/components/Chat/hooks/useSessionManager.ts:14-23` (return type)
- Test: `src/components/Chat/hooks/__tests__/useSessionManager.test.tsx`

**Interfaces:**
- Produces:
  ```ts
  export type SessionPatch = { title?: string; pinned?: boolean; archived?: boolean };
  export async function updateSession(sessionId: string, patch: SessionPatch): Promise<void>;
  // UseSessionManagerReturn gains:
  pinSession: (sessionId: string, pinned: boolean) => Promise<void>;
  renameSession: (sessionId: string, title: string) => Promise<void>;
  archiveSession: (sessionId: string, archived: boolean) => Promise<void>;
  ```

- [ ] **Step 1: Write the failing hook test**

Assert that `pinSession('s1', true)` calls `updateSession` with `{pinned:true}` and updates `sessions` in place without a refetch; same for rename and archive. Mock `backendSessionClient`.

- [ ] **Step 2: Run it and confirm it fails**

Run: `npx jest src/components/Chat/hooks/__tests__/useSessionManager.test.tsx -t pin`
Expected: FAIL — `pinSession is not a function`.

- [ ] **Step 3: Implement**

`updateSession` PUTs to `/api/sessions/${id}` and resolves on 2xx. Each manager action awaits it, then patches the local list; on failure it rethrows so the rail can show an error.

- [ ] **Step 4: Run the hook tests and the Chat suite**

Run: `npx jest src/components/Chat/hooks src/components/Chat`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/services/backendSessionClient.ts src/components/Chat/hooks
git commit -m "feat(chat): pin, rename and archive sessions from the client"
```

---

### Task 3: Session rail grouped and actionable

**Files:**
- Modify: `src/components/Chat/components/SessionSidebar/SessionSidebar.tsx`
- Add: `src/components/Chat/components/SessionSidebar/sessionGroups.ts`
- Test: `src/components/Chat/components/SessionSidebar/SessionSidebar.test.tsx`

**Interfaces:**
- Produces: `groupSessions(sessions: SessionMetadata[], now: Date): Array<{ id: 'pinned'|'today'|'week'|'older'; label: string; sessions: SessionMetadata[] }>`. Pinned sessions appear only under Pinned; archived sessions are excluded from every group.

- [ ] **Step 1: Write the failing grouping test**

```ts
it('groups by age, hoists pinned, and hides archived', () => {
  const groups = groupSessions([pinned(new Date()), recent(), old(), archived()], now);
  expect(groups.map(g => g.id)).toEqual(['pinned','today','older']);
  expect(groups.flatMap(g => g.sessions).some(s => s.archived)).toBe(false);
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `npx jest src/components/Chat/components/SessionSidebar -t groups`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement grouping and row actions**

Render group headers. Each row keeps its current title, delete and share controls, and gains a menu: Pin/Unpin, Rename, Archive. Rename is an inline input that saves on Enter and cancels on Escape. Archive removes the row from the default view; a footer switch "Show archived" reveals it with Unarchive.

- [ ] **Step 4: Test the row actions**

Pin calls the manager and the row moves under Pinned; rename saves the new title; archive removes the row and the footer switch restores it.

- [ ] **Step 5: Run the sidebar suite**

Run: `npx jest src/components/Chat/components/SessionSidebar`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/components/Chat/components/SessionSidebar
git commit -m "feat(chat): group the session rail and add pin, rename and archive"
```

---

### Task 4: Workspace shell

**Files:**
- Modify: `src/components/Chat/Chat.tsx:286-320`
- Modify: `src/components/Chat/hooks/useChatScene.ts` (keep only if the page tab still needs it)
- Add: `src/components/Chat/components/Workspace/WorkspaceLayout.tsx`
- Test: `src/components/Chat/Chat.test.tsx`

**Interfaces:**
- Produces: `WorkspaceLayout` props `{ rail: ReactNode; chat: ReactNode; pane: ReactNode; railOpen: boolean; paneOpen: boolean; onToggleRail; onTogglePane }`. It renders three flex columns and, below 768px, two drawers.

- [ ] **Step 1: Write the failing layout test**

Render the workspace with marker nodes in each slot. Assert all three render wide, that toggling the pane emits the callback and the chat node is still mounted, and that at 375px the rail and pane render as drawers (role `dialog`) with the chat visible.

- [ ] **Step 2: Run it and confirm it fails**

Run: `npx jest src/components/Chat/Chat.test.tsx -t workspace`
Expected: FAIL — `WorkspaceLayout` not found.

- [ ] **Step 3: Implement the layout and rewire Chat**

`Chat.tsx` stops using the scenes split for the page: it renders `WorkspaceLayout` with the session rail, the chat scene's interface component, and a right pane. The right pane has two tabs: **Evidence** (Task 5) and **Page** (the existing `SidePanel`, with `kioskModeEnabled` and `readOnly` passed as today). `chatPanelPosition` now chooses the side of the pane, not the split order.

- [ ] **Step 4: Keep the page behaviour**

Existing tests for kiosk mode, page refs and the 768px breakpoint must still pass. Where a test named the scenes split, retarget it at the pane's Page tab.

- [ ] **Step 5: Run the Chat suite and the browser check**

Run: `npx jest src/components/Chat`, then `npm run build` and open the app page. Expected: three columns at 1920px, drawers at 375px, no horizontal scroll.

- [ ] **Step 6: Commit**

```bash
git add src/components/Chat
git commit -m "feat(chat): render the workspace shell with a rail and an evidence pane"
```

---

### Task 5: Evidence canvas

**Files:**
- Add: `src/components/Chat/components/Evidence/EvidencePanel.tsx`
- Add: `src/components/Chat/components/Evidence/deriveEvidence.ts`
- Test: `src/components/Chat/components/Evidence/deriveEvidence.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type EvidenceItem =
    | { kind: 'report'; key: string; messageIndex: number; report: AgentFinalReport }
    | { kind: 'panel'; key: string; messageIndex: number; call: RenderedToolCall }
    | { kind: 'citations'; key: string; messageIndex: number; evidence: AgentEvidenceItem[] };
  export function deriveEvidence(messages: ChatMessage[]): EvidenceItem[];
  ```

- [ ] **Step 1: Write the failing derivation test**

Two assistant messages, each with a distinct `finalReport`: the result has two report items with distinct keys. A third message without a report adds nothing. Re-deriving after appending a follow-up does not duplicate an earlier item.

- [ ] **Step 2: Run it and confirm it fails**

Run: `npx jest src/components/Chat/components/Evidence -t derive`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the derivation and the panel**

`deriveEvidence` walks messages in order and emits one item per report, one per renderable tool response (graph, logs, traces) and one citation group per message. Keys are `kind:messageIndex:callIndex`. `EvidencePanel` renders the newest item expanded, the rest collapsed, with a list on top; each item reuses `FinalReportCard`, `GraphRenderer`, `LogsRenderer` or `TracesRenderer` unchanged.

- [ ] **Step 4: Test the panel renders and survives a follow-up**

Render with one report and one panel, assert both, then rerender with an appended message and assert the same two items and the same expanded key.

- [ ] **Step 5: Run the tests**

Run: `npx jest src/components/Chat/components/Evidence`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/components/Chat/components/Evidence
git commit -m "feat(chat): derive an evidence canvas from the session messages"
```

---

### Task 6: Answer chrome

**Files:**
- Add: `src/components/Chat/components/ChatMessage/StepChips.tsx`
- Add: `src/components/Chat/components/ChatMessage/FollowUpChips.tsx`
- Modify: `src/components/Chat/components/ChatMessage/ChatMessage.tsx:255-275`
- Test: `src/components/Chat/components/ChatMessage/ChatMessage.test.tsx`

**Interfaces:**
- Produces: `StepChips` props `{ calls: RenderedToolCall[] }`; `FollowUpChips` props `{ suggestions: string[]; onPick: (text: string) => void }`.

- [ ] **Step 1: Write the failing test**

A message with three tool calls renders three chips named from the tool ("Searched Loki"), a "Show raw" toggle that reveals the existing `ToolCallsSection`, and no duplicate raw log by default.

- [ ] **Step 2: Run it and confirm it fails**

Run: `npx jest src/components/Chat/components/ChatMessage -t chips`
Expected: FAIL — component not found.

- [ ] **Step 3: Implement**

`StepChips` maps a tool name to a verb and target ("Queried Prometheus", "Searched Loki", "Ran `name`" otherwise) and keeps `ToolCallsSection` behind a disclosure. `FollowUpChips` renders fill-only buttons; the chat passes `onPick` that sets the composer text without sending.

- [ ] **Step 4: Run the message suite**

Run: `npx jest src/components/Chat/components/ChatMessage`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/Chat/components/ChatMessage
git commit -m "feat(chat): render tool steps as chips and add follow-up suggestions"
```

---

### Task 7: Composer mode, effort and context

**Files:**
- Modify: `src/components/Chat/components/ChatInput/ChatInput.tsx`
- Add: `src/components/Chat/components/ChatInput/ModePicker.tsx`
- Add: `src/components/Chat/components/ChatInput/ContextPicker.tsx`
- Modify: `src/components/Chat/scenes/ChatInterfaceScene.tsx` (composer wiring)
- Test: `src/components/Chat/components/ChatInput/ChatInput.test.tsx`

**Interfaces:**
- Produces: `ChatMode = 'chat' | 'investigate' | 'dashboard' | 'learn'`; `ChatEffort = 'fast' | 'deep'`. `ChatInput` gains props `{ mode; onModeChange; effort; onEffortChange; attachments; onAttachmentsChange }`.

- [ ] **Step 1: Write the failing test**

Pick each mode and assert the skill sent with the run (`investigate` → `investigating-alerts`, `dashboard` → `building-dashboards`, `learn` and `chat` send none). Pick `deep` and assert the `large` model slot. Attach a datasource from `@` and assert a chip and that removing it clears the attachment.

- [ ] **Step 2: Run it and confirm it fails**

Run: `npx jest src/components/Chat/components/ChatInput -t mode`
Expected: FAIL.

- [ ] **Step 3: Implement**

Mode is a pill left of the send button; effort a segmented control beside the model selector, with the model selector still authoritative when a model is pinned. `@` opens a popover with three buckets fed by the existing clients (`getDataSourceSrv`, dashboard search, label names via the selected datasource), and each attachment renders as a chip above the textarea.

- [ ] **Step 4: Test that mode and attachments reach the run request**

Assert `useChat` receives the skill and the context list; the existing `/skill` slash command still works and takes precedence.

- [ ] **Step 5: Run the composer and Chat suites**

Run: `npx jest src/components/Chat/components/ChatInput src/components/Chat`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/components/Chat
git commit -m "feat(chat): add mode, effort and context to the composer"
```

---

### Task 8: Grafana handoff

**Files:**
- Modify: `src/module.tsx` (register three links)
- Add: `src/services/contextPayload.ts`
- Modify: `src/pages/Home.tsx` (parse and render)
- Test: `src/services/__tests__/contextPayload.test.ts`, `src/pages/Home.test.tsx` (new)
- Modify: `src/plugin.json` (`extensions.addedLinks` metadata for the catalog)

**Interfaces:**
- Produces:
  ```ts
  export type WorkspaceContext = { source: 'panel'|'explore'|'palette'; dashboardUid?: string; panelId?: number; title?: string; timeRange?: { from: string; to: string }; queries?: unknown[] };
  export function encodeContext(ctx: WorkspaceContext): string;   // base64url JSON
  export function decodeContext(raw: string | null): WorkspaceContext | null;
  export function contextSummary(ctx: WorkspaceContext): string[]; // chips
  ```

- [ ] **Step 1: Write the failing codec test**

Round-trip a panel payload; a malformed string and an over-long string both return `null` (never throw). The summary names the dashboard, the panel and the time range.

- [ ] **Step 2: Run it and confirm it fails**

Run: `npx jest src/services/__tests__/contextPayload.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Register the links**

In `module.tsx`, after the plugin is constructed, call `addLink` three times: `PanelMenu` target for "Ask O11y about this panel" (dashboard UID, panel id, title, time range, targets from the context), `ExploreToolbarAction` for "Ask O11y" (Explore queries and range), `CommandPalette` for "Ask O11y: open a chat". Each `onClick` navigates to `/a/<pluginId>/?context=<payload>`.

- [ ] **Step 4: Parse in Home**

`Home` decodes `context` once. Valid → chips above the composer and the summary prepended to the first user message. Invalid → one `Alert severity="warning"` and a normal chat. No empty error page.

- [ ] **Step 5: Test the page**

Assert chips and the first-message prefix for a valid payload; assert the warning and a usable composer for a malformed one.

- [ ] **Step 6: Run the suites**

Run: `npx jest src/services src/pages`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/module.tsx src/services/contextPayload.ts src/pages/Home.tsx src/plugin.json
git commit -m "feat(chat): open the workspace from a panel, Explore or the palette"
```

---

### Task 9: Final verification

- [ ] **Step 1: Run every gate**

```bash
npm run typecheck
npx jest src/components/Chat src/pages src/services
npm run lint:standards
go build ./...
go test ./pkg/... -count=1
```

Expected: all exit 0.

- [ ] **Step 2: Browser check at 1920px and 375px**

Run the dev stack, open the app page. Assert: three columns; the canvas holds a report and a panel after a run; a follow-up keeps them; the rail groups and pins; 375px has no horizontal scroll and both drawers work; a panel handoff opens with chips. Record the observations in `pr-body.md`.

- [ ] **Step 3: Close PR 281**

Comment that it is superseded by this feature, then close it without merging.

- [ ] **Step 4: Commit any fix the browser check finds**

```bash
git add -A src
git commit -m "fix(chat): align the workspace after the browser check"
```
