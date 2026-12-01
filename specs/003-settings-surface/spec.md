# Feature Specification: Settings surface rework

**Feature Branch**: `003-settings-surface`

**Created**: 2026-12-01

**Status**: Draft

**Input**: User description: "The general UX on chat sessions, how the session view integrates with Grafana core, and even more in the settings, is way less natural and easy to use in Ask O11y compared to Grafana Assistant. Rework it. Settings first."

## Context

Ask O11y keeps its settings inside the Grafana plugin catalog page at
`/plugins/consensys-asko11y-app`. The owner decided on 2026-12-01 to keep that location and to
keep access limited to users with the Admin role. The owner also decided that every setting
is org-wide, with no per-user settings.

The page works, but its arrangement does not read as a product surface. Four defects cause
that:

1. **A save ejects the user.** Every save path calls `updatePluginAndReload`
   (`src/components/AppConfig/AppConfig.tsx:2059-2068`), which calls
   `window.location.reload()` after a successful write. The page reloads on every save.
2. **Controls sit unframed on the page background.** There are no cards, no section
   descriptions and no consistent control widths. Each control takes the width its content
   needs, so the page reads as a form dump.
3. **Headings repeat the tab.** The tab already says "Agent Runtime", and the panel below it
   prints "Agent Runtime" again. The same duplication exists for MCP and Service Graph.
4. **One tab is split across the file.** The `general` tab renders its LLM fieldset at
   `AppConfig.tsx:1253-1277` and its display fieldset at `:1772-1813`, with six other tabs'
   panels between the two halves. That is a structural defect, not a style choice.

The plugin catalog chrome around the page — breadcrumb, Uninstall and Disable buttons, plugin
tab bar, metadata rail, signature banner — is outside this feature. The owner decided to keep
it.

This feature reworks the settings surface in place. It changes layout, labels and the save
path. It changes no stored setting key and no backend contract.

### Base revision

The line numbers and the file list in this document describe **PR 283
(`feat/settings-legacy`), not `origin/main`**. On `origin/main` the file is 2 250 lines,
`src/components/Settings/` does not exist, and the six context-management controls that 283
removes are still present.

This feature builds on two changes that are open as PRs:

| Order | PR | What 003 needs from it |
|---|---|---|
| 1 | 282 `feat/agent-efficiency` | Nothing directly, but 283 is stacked on it |
| 2 | 283 `feat/settings-legacy` | The tab registry, the four groups, the six-control removal, the legacy field removal |
| 3 | 003 (this feature) | The page rework |

283 fails CI today with three unused symbols (`pkg/skills/skill.go:242`, two helpers in
`pkg/agent/context_window_test.go`). Those three are fixed before 283 lands; the fix is not
part of this feature.

`origin/main` is therefore not the base for this work. The base is `main` after 282 and 283
merge.

## Goals

- A save leaves the user on the same section, at the same scroll position, with a
  confirmation in view.
- Each section reads as a titled card with one sentence that says what it controls.
- Labels name the thing the section controls, not the implementation.
- Every control on the page appears exactly once, in a section where a reader expects it.
- The code is one shell plus one component per section, so a later change touches one file.

## Non-Goals

- Moving settings off the plugin catalog page, or adding an app route.
- Granting settings access to users without the Admin role.
- Per-user settings of any kind.
- New settings, or new `jsonData` keys.
- Any change to the Go backend, `openapi.json`, or the settings API.
- Reworking the Skills, Workflows or Prompt editors' behaviour. Their labels and their
  section wrapper may change; their internals do not.

## Anti-Goals

- **No autosave.** A settings-form section saves only when the user presses Save. The three
  action-driven sections keep their own save controls, per FR-12.
- **No wizard or multi-step flow.** A section stays reachable in one click.
- **No hidden controls.** Collapsing a card hides nothing that a section needs to be
  understood.
- **No style fork.** Use `@grafana/ui` components and theme tokens; do not introduce a
  second visual language.

## Constraints

- Tab ids are internal. `general` becomes `display`, because the token budget leaves that
  section; the other six ids stay. `getInitialSettingsTab` maps the legacy `general` value
  from the hash and from sessionStorage to `display`, so a returning user keeps their place.
- There are no groups. The settings surface is one row of seven sections. The group pills and
  the group partition are removed; nothing persists them.
- Existing validation must survive: token limits, MCP server validation, duplicate header
  detection, prompt length, and the disabled states driven by read-only or missing
  permissions.
- Every existing `data-testid` stays. Tests may change their path, not their target.
- No new runtime dependency.
- Gates: `npm run typecheck`, `npx jest src/components/AppConfig`,
  `npm run lint:standards`, `go build ./...`, `go test ./pkg/... -count=1`.

## Approaches Considered

### A — Reskin in place (rejected)

Change labels and copy, add a card around each fieldset, keep the single 2 078-line component
and the reloading save.

- Cheapest, and it fixes defects 2 and 3.
- Leaves defect 1, the defect the user feels on every save.
- Leaves defect 4, so the next change re-creates the same split.

### B — Section components, cards, in-place save (chosen)

Extract one component per section. Render each section as titled cards. Replace the reloading
save with a write plus a local update, and share the saved settings with the app page through
a small module store.

- Fixes all four defects.
- Touches the shell and the save path, which is the risky part, so it needs its own tests.
- Sets up the chat work: the chat reads `kioskModeEnabled`, `chatPanelPosition` and
  `mcpServers` from the same settings (`src/components/Chat/Chat.tsx:60-61,168`).

### C — Settings route plus product shell (rejected by owner)

Move the product settings to `/a/consensys-asko11y-app/settings` with its own nav entry, and
keep only enablement on the catalog page.

- Best surface, because it escapes the catalog chrome.
- Rejected on 2026-12-01: the owner accepts Admin-only access from the catalog page.
- Recorded here so a later reader does not re-propose it without the reason.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The admin saves a section without losing their place (Priority: P1)

An admin changes the tool discovery threshold in Runtime and presses Save. The page stays
where it is. The section shows that it saved, and the tab's dirty marker clears.

**Why this priority**: This is the defect the user feels on every edit.

**Independent Test**: Load the page, change one value in Runtime, press Save. Assert that no
navigation or reload occurred (`window.location` unchanged, a sentinel set on `window`
survives), that the "Saved" confirmation appeared, and that the tab marker cleared.

**Acceptance Scenarios**:

1. **Given** a saved page with no edits, **When** the admin changes one value and saves,
   **Then** the request succeeds, the confirmation appears, the dirty marker clears, and the
   URL and the scroll position do not change.
2. **Given** a failed write, **When** the admin saves, **Then** the section shows an error,
   the dirty marker stays, and the entered values stay on screen.
3. **Given** the admin saves Display settings, **When** they open the chat without a browser
   reload, **Then** the chat uses the new kiosk and panel position values.

### User Story 2 - The admin finds a setting by its meaning (Priority: P1)

An admin wants to change how the chat panel sits and how much context the model gets. They
find the first under Display and the second under Runtime, because each section names its
object and each card says what it controls.

**Independent Test**: For each of the seven sections, read the tab label and the card titles;
assert that every control sits under a card whose title and description name its effect.

**Acceptance Scenarios**:

1. **Given** the page is open on any section, **When** the admin reads the top of the panel,
   **Then** the heading appears once, not twice.
2. **Given** the admin reads a card, **When** they finish the description sentence, **Then**
   they know what changes when they save.

### User Story 3 - The admin sees the whole inventory in a stable order (Priority: P2)

An admin scans the page and finds every control that exists today, once, in a predictable
place. No control moved to another section except Max Total Tokens.

**Independent Test**: A test renders each section and asserts its control test ids, and the
suite asserts the union equals the inventory recorded by this feature.

**Acceptance Scenarios**:

1. **Given** the page, **When** the admin visits all seven sections, **Then** each control in
   the inventory appears exactly once.
2. **Given** an unsaved edit in one section, **When** the admin moves to another section,
   **Then** the first section keeps its dirty marker and its values.

### User Story 4 - Empty sections explain themselves (Priority: P3)

An admin opens MCP servers on a fresh install, or Workflows before any workflow exists. The
section says what it is for and offers the action that creates the first entry.

**Independent Test**: Render each section with an empty collection and assert the empty-state
text and the action control.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-1** Each of the seven sections renders from its own component under
  `src/components/AppConfig/sections/`. `AppConfig` keeps the shell: one tab row, the dirty
  map, save coordination and validation. No group pills and no group partition remain.
- **FR-2** The tab label is the section title. No panel repeats the section title as a
  second heading.
- **FR-3** Each group of related controls renders inside a card with one description sentence of
  at most 140 characters. A card has a title when the section holds more than one card. A
  section with a single card uses the tab label as its title and renders no card heading.
- **FR-4** Fields inside a card use the `@grafana/ui` `Field` pattern. Short numeric inputs
  have a bounded width; long text inputs span the card; no control keeps a width set by its
  value.
- **FR-5** A save writes with `updatePlugin` and does not reload the window. The save path
  updates `savedJsonData` and the shared settings store, then clears the dirty marker.
- **FR-5b** After a successful write, the save path re-reads
  `GET /api/plugins/:pluginId/settings` and applies the response to local state and to the
  store. This is the refresh that the reload provided. It keeps `secureJsonFields`,
  `deletedSecureKeys`, the Skills "customized" badge, Reset and Delete in step with the
  server. If the re-read fails, the save still counts as successful and the next mount
  re-reads.
- **FR-6** A successful save shows a confirmation in the section for at least three seconds.
  A failed save shows the error and keeps the values and the dirty marker.
- **FR-7** Labels change with their ids where the meaning changed:
  `general` → id `display`, label "Display"; `agent-runtime` → label "Runtime"
  (id unchanged); `mcp` → label "MCP servers" (id unchanged); `prompts` → label
  "System prompt" (id unchanged). `service-graph`, `skills` and `workflows` keep both.
  `getInitialSettingsTab` maps a legacy `general` value to `display` in the hash and in
  sessionStorage.
- **FR-8** `maxTotalTokens` moves from the `general` section to the `agent-runtime` section.
  No other control changes section.
- **FR-9** Two sections have an empty state: **MCP servers** with no external server, and
  **Workflows** with no workflow. Each states what the section is for and offers the action
  that creates the first entry. **Skills has no empty state**: the registry embeds bundled
  skills (`pkg/skills/registry.go`), so the list is never empty. `SkillsTab.tsx:139` renders
  `<FieldSet label="Skills">`, which repeats the tab title; that label is removed as part of
  FR-2.
- **FR-10** The shared settings store is a module with `get`, `set`, `subscribe` and a
  `seeded` flag. `App` seeds it from `props.meta.jsonData` **only when it is unseeded**, so a
  stale `plugin.meta` after a config-page save cannot overwrite the saved values. `AppConfig`
  seeds it on first mount if unseeded, and writes to it after every successful save. `Home`
  reads it, so the chat sees a saved change without a browser reload.
- **FR-11** All existing behaviour survives: token validation, MCP validation, duplicate
  header detection, secret header handling, the MCP payload builder, prompt length limit,
  per-tab dirty tracking, hash and sessionStorage restore, and every `data-testid`. The
  disabled states that survive are the existing validation-driven ones (four Save controls),
  the dependency-driven ones (built-in MCP unavailable, local port off, Graphiti
  disconnected) and the collision-driven one (duplicate headers). There is **no read-only
  mode** on this page; access is the `role: Admin` include and the `settings:write` action in
  `src/plugin.json`.
- **FR-12** The save unit differs by section. **Display, Runtime, MCP servers and Service
  graph** are settings-form sections with one Save control each, rendered by the shell.
  **Skills, Workflows and System prompt** keep their own save controls inside their
  components; the shell renders no Save for them and shows no dirty marker for them. The
  shared `updatePlugin` path and the store update apply to all seven.

### Key Entities

- **Section**: one tab. Has an id (frozen), a label, a group and one component.
- **Card**: one titled group of controls inside a section, with a description and its own
  layout.
- **Settings-form section**: Display, Runtime, MCP servers, Service graph. One Save control
  each, rendered by the shell.
- **Action-driven section**: Skills, Workflows, System prompt. Their own save controls, no
  shell Save, no dirty marker.
- **Settings store**: the in-memory `AppPluginSettings` shared by the config page and the app
  page for the life of the browser tab, with a `seeded` flag so boot data cannot overwrite a
  saved value.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-1** `grep -rn "location.reload" src/components/AppConfig` returns no match.
- **SC-2** No section renders its title twice. A test asserts one heading per section.
- **SC-3** The control inventory is complete and each entry appears once across the seven
  sections. The inventory is captured **before** extraction as a test: it renders the page
  and records every input and switch by `data-testid`, or, when a control has none, by its
  accessible label. The new tests assert the same inventory, so a dropped control fails the
  suite. The inventory covers form controls only. Actions (Save, Add server, Apply, Refresh),
  read-outs (Graphiti status, topology view) and modals are outside it and are covered by
  their existing tests.
- **SC-4** `npm run typecheck`, `npx jest src/components/AppConfig`,
  `npm run lint:standards`, `go build ./...` and `go test ./pkg/... -count=1` exit 0.
- **SC-5** A save changes neither the URL nor the active section, and no full page load
  happens.
- **SC-6** After saving Display, the chat shows the new value without a browser reload.
- **SC-7** `AppConfig.tsx` holds no section's JSX: every section renders from a component
  under `src/components/AppConfig/sections/`. There is no line cap; a section may use more
  than one file when its editor is already separate.

## Assumptions

- `POST /api/plugins/:pluginId/settings` applies the change to the running plugin instance.
  The backend rebuilds from `jsonData` in `NewPlugin` (`pkg/plugin/plugin.go:274`), so no
  browser reload is needed for the backend to use a new value.
- `GET /api/plugins/:pluginId/settings` returns the updated settings and requires admin,
  which the page already requires. It is the refresh path of FR-5b.
- The settings store lives in the plugin's frontend bundle, so the config page and the app
  page share one instance inside one browser tab. A hard reload re-seeds it from boot data.
  A save made in a different browser tab is not seen until the next reload.
- Admin-only access stays. The page keeps the `role: Admin` include in `src/plugin.json`.
- The catalog chrome stays. The owner accepted it on 2026-12-01.

## Contract Changes

None. No `jsonData` key changes name or meaning, and `maxTotalTokens` keeps its key while it
changes section.

## RBAC

Unchanged. The config page keeps `consensys-asko11y-app.settings:write` and the `Admin` role.

## Superseded Work

- **PR 283 (`feat/settings-legacy`) is a prerequisite, not superseded.** It supplies the tab
  registry, the four groups, the six-control removal and the legacy field removal that this
  feature builds on. It fails CI with three unused symbols; fixing those is a separate commit
  before it lands. This feature replaces only the layout inside its tabs and its save path.
- **PR 282 (`feat/agent-efficiency`)** is independent and lands first.
- **PR 281 (`feat/chat-surface`)** stays open. Its responsive sidebar is not touched by this
  feature; the chat project decides later whether to keep it.

This corrects an earlier statement in this session that 281 and 283 would close.

## What Is Left to the Builder

- The exact card chrome: border, background and spacing tokens.
- The save control's position inside a long section, provided it does not overlap content.
- The confirmation component: inline text, `Alert`, or a toast.
- The empty-state copy.
- Whether Max Total Tokens stays alone in its card or shares one with the runtime controls.
