# Settings Surface Rework Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rework the Ask O11y plugin settings page in place so each section reads as a titled card and a save no longer reloads the window.

**Architecture:** One component per settings section under `src/components/AppConfig/sections/`; `AppConfig.tsx` keeps the group pills, the tab row, the form state and the save coordination. A new module store holds the saved settings and is seeded once from boot data, so the config page and the chat share the same values without a reload. Saves write with `updatePlugin`, then re-read the settings to reconcile server-derived state.

**Tech Stack:** React 18, TypeScript, `@grafana/ui` 13.1, Jest + @testing-library/react, `react-use`.

**Spec:** `specs/003-settings-surface/spec.md`

**Base:** `main` after PR #282 and PR #283 merge. PR #283 supplies the tab registry and removes the six context-management controls; this plan moves the remaining code.

## Global Constraints

- Tab ids are internal. `general` becomes `display`; the other six ids stay. A legacy `general` value in the hash or in sessionStorage maps to `display`.
- There are no groups: one tab row of seven sections. The group pills and the partition are removed.
- `maxTotalTokens` keeps its key. Only its section changes.
- No new runtime dependency. No new `jsonData` key. No Go, `openapi.json` or settings-API change.
- Settings stay on the plugin config page and stay Admin-only. No route.
- Every existing `data-testid` stays. A section may move it, not rename it.
- Card descriptions are one sentence, at most 140 characters, plain prose.
- Gates after every task: `npm run typecheck`, `npm run lint:standards`. Before a commit that touches Go: `go build ./...`, `go test ./pkg/... -count=1`.

## Review Focus

These are the failure modes the spec implies but no single requirement names. Each has a test in the task that owns the code.

1. **A save must not discard unsaved edits in another section.** The admin edits MCP, switches to Display, saves, and comes back: the MCP edits must still be there and still be dirty. (Task 5)
2. **A failed save must keep the user's input.** A 403 or a network error leaves the values on screen, the section dirty, and an error in view. (Task 5)
3. **Stale boot data must not overwrite a saved value.** `props.meta.jsonData` is captured at page load; after a save it is older than the store. Seeding must happen once. (Task 2)
4. **Secret MCP headers must not drift after a save without a reload.** A deleted header must not still read as saved. The re-read after the write replaces `secureJsonFields`. (Task 5)
5. **The active section must survive the label change.** The hash and sessionStorage carry ids, so a renamed label must not reset the user to the first tab. (Task 6)

---

### Task 1: Plugin settings store

**Files:**
- Create: `src/services/pluginSettings.ts`
- Test: `src/services/__tests__/pluginSettings.test.ts`

**Interfaces:**
- Consumes: `AppPluginSettings` from `src/types/plugin.ts`.
- Produces:
  ```ts
  export function seedPluginSettings(settings: AppPluginSettings): void;
  export function getPluginSettings(): AppPluginSettings;
  export function setPluginSettings(settings: AppPluginSettings): void;
  export function subscribePluginSettings(listener: () => void): () => void;
  export function resetPluginSettings(): void; // test setup only
  ```

- [ ] **Step 1: Write the failing test**

```ts
import {
  getPluginSettings,
  resetPluginSettings,
  seedPluginSettings,
  setPluginSettings,
  subscribePluginSettings,
} from '../pluginSettings';

beforeEach(() => resetPluginSettings());

it('returns an empty object before it is seeded', () => {
  expect(getPluginSettings()).toEqual({});
});

it('seeds once and ignores a later seed', () => {
  seedPluginSettings({ kioskModeEnabled: false });
  seedPluginSettings({ kioskModeEnabled: true });
  expect(getPluginSettings().kioskModeEnabled).toBe(false);
});

it('notifies subscribers when settings are set', () => {
  const listener = jest.fn();
  const unsubscribe = subscribePluginSettings(listener);
  setPluginSettings({ kioskModeEnabled: true });
  expect(listener).toHaveBeenCalledTimes(1);
  unsubscribe();
  setPluginSettings({ kioskModeEnabled: false });
  expect(listener).toHaveBeenCalledTimes(1);
});
```

- [ ] **Step 2: Run the test and confirm it fails**

Run: `npx jest src/services/__tests__/pluginSettings.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the store**

Module-level `let settings: AppPluginSettings = {}`, `let seeded = false`, and a `Set<() => void>` of listeners. `seedPluginSettings` writes only when `!seeded`, then sets `seeded = true`. `setPluginSettings` replaces the object and calls every listener. `resetPluginSettings` clears the value, the flag and the listeners.

- [ ] **Step 4: Run the test and confirm it passes**

Run: `npx jest src/services/__tests__/pluginSettings.test.ts`
Expected: PASS, 3 tests.

- [ ] **Step 5: Commit**

```bash
git add src/services/pluginSettings.ts src/services/__tests__/pluginSettings.test.ts
git commit -m "feat(config): add the shared plugin settings store"
```

---

### Task 2: App and AppConfig use the store

**Files:**
- Modify: `src/components/App/App.tsx`
- Modify: `src/components/App/App.test.tsx`

**Interfaces:**
- Consumes: `seedPluginSettings`, `getPluginSettings`, `subscribePluginSettings` from Task 1.
- Produces: `App` passes the store's current settings to `Home` as `pluginSettings`.

- [ ] **Step 1: Write the failing test**

Extend `App.test.tsx`. Keep the existing `Home` mock; change it to capture props:

```tsx
jest.mock('../../pages/Home', () => ({
  __esModule: true,
  default: (props: { pluginSettings: { kioskModeEnabled?: boolean } }) => (
    <div data-testid="home">kiosk:{String(props.pluginSettings.kioskModeEnabled)}</div>
  ),
}));

it('re-renders Home when the settings store changes, and ignores a later boot seed', async () => {
  render(<App {...propsWith({ kioskModeEnabled: false })} />);
  expect(await screen.findByTestId('home')).toHaveTextContent('kiosk:false');

  act(() => setPluginSettings({ kioskModeEnabled: true }));
  expect(await screen.findByTestId('home')).toHaveTextContent('kiosk:true');

  act(() => seedPluginSettings({ kioskModeEnabled: false }));
  expect(await screen.findByTestId('home')).toHaveTextContent('kiosk:true');
});
```

Reset the store in `beforeEach`. `propsWith` is a local helper that builds `AppRootProps` with `meta.jsonData` set from its argument.

- [ ] **Step 2: Run the test and confirm it fails**

Run: `npx jest src/components/App/App.test.tsx`
Expected: FAIL — the second assertion still reads `kiosk:false`.

- [ ] **Step 3: Wire App to the store**

Seed in the `useState` initializer, so it runs once before any subscription:

```tsx
const [pluginSettings, setPluginSettings] = useState<AppPluginSettings>(() => {
  seedPluginSettings(props.meta.jsonData || {});
  return getPluginSettings();
});
useEffect(() => subscribePluginSettings(() => setPluginSettings(getPluginSettings())), []);
```

`Home` keeps its current prop type. Delete the `if (!i18nReady)` early return's dependence on `pluginSettings` — it does not use it.

- [ ] **Step 4: Run the test and confirm it passes**

Run: `npx jest src/components/App/App.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/App/App.tsx src/components/App/App.test.tsx
git commit -m "feat(config): serve saved settings to the app through the store"
```

---

### Task 3: SettingsCard and SectionSaveBar

**Files:**
- Create: `src/components/AppConfig/SettingsCard.tsx`
- Create: `src/components/AppConfig/SectionSaveBar.tsx`
- Create: `src/components/AppConfig/sections/types.ts`
- Test: `src/components/AppConfig/SettingsCard.test.tsx`
- Test: `src/components/AppConfig/SectionSaveBar.test.tsx`

**Interfaces:**
- Produces:
  ```ts
  // sections/types.ts
  export interface SettingsFormState { /* the inline shape AppConfig keeps today, moved unchanged */ }
  export interface SectionSaveState {
    dirty: boolean;
    status: 'idle' | 'saving' | 'saved' | 'error';
    error?: string;
    disabled?: boolean;
    onSave: () => void;
  }
  ```
  `SettingsCard` props: `{ title?: string; description?: string; children: ReactNode; testId?: string }`.
  `SectionSaveBar` props: `SectionSaveState`.

  `SettingsFormState` is the existing inline state object moved to this file with every field name and type unchanged. `AppConfig` and every section import it, so `onChange` is typed `(patch: Partial<SettingsFormState>) => void` throughout.

- [ ] **Step 1: Write the failing tests**

```tsx
// SettingsCard.test.tsx
it('renders no heading when the title is omitted', () => {
  render(<SettingsCard description="Layout only."><span>body</span></SettingsCard>);
  expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  expect(screen.getByText('Layout only.')).toBeInTheDocument();
});

it('renders one heading when a title is given', () => {
  render(<SettingsCard title="Tool discovery">body</SettingsCard>);
  expect(screen.getByRole('heading', { name: 'Tool discovery' })).toBeInTheDocument();
});

// SectionSaveBar.test.tsx
it('disables Save until the section is dirty', () => {
  const { rerender } = render(<SectionSaveBar {...base} dirty={false} />);
  expect(screen.getByRole('button', { name: /save/i })).toBeDisabled();
  rerender(<SectionSaveBar {...base} dirty={true} />);
  expect(screen.getByRole('button', { name: /save/i })).toBeEnabled();
});

it('shows the confirmation after a save and the error after a failure', () => {
  const { rerender } = render(<SectionSaveBar {...base} dirty={false} status="saved" />);
  expect(screen.getByText(/saved/i)).toBeInTheDocument();
  rerender(<SectionSaveBar {...base} dirty={true} status="error" error="Forbidden" />);
  expect(screen.getByText('Forbidden')).toBeInTheDocument();
});
```

`base` is `{ status: 'idle' as const, onSave: jest.fn() }`.

- [ ] **Step 2: Run both tests and confirm they fail**

Run: `npx jest src/components/AppConfig/SettingsCard.test.tsx src/components/AppConfig/SectionSaveBar.test.tsx`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement the two components**

`SettingsCard` renders a `div` with `theme.colors.background.secondary`, a 1px `theme.colors.border.weak` border, `theme.shape.borderRadius(1)` and `p-4`. When `title` is present it renders an `h3` with the title and the description under it; the container gets `aria-labelledby` pointing at the heading id.

`SectionSaveBar` renders a right-aligned row: a `Button` labelled **Save changes** (`variant="primary"`, disabled unless `dirty` and not `disabled` and `status !== 'saving'`), the text **Saved** with a check icon when `status === 'saved'`, and an `Alert severity="error"` with `error` when `status === 'error'`.

- [ ] **Step 4: Run both tests and confirm they pass**

Run: `npx jest src/components/AppConfig/SettingsCard.test.tsx src/components/AppConfig/SectionSaveBar.test.tsx`
Expected: PASS, 4 tests.

- [ ] **Step 5: Commit**

```bash
git add src/components/AppConfig/SettingsCard.tsx src/components/AppConfig/SectionSaveBar.tsx src/components/AppConfig/sections/types.ts src/components/AppConfig/SettingsCard.test.tsx src/components/AppConfig/SectionSaveBar.test.tsx
git commit -m "feat(config): add the settings card and section save bar"
```

---

### Task 4: Characterization inventory test

**Files:**
- Modify: `src/components/testIds.ts` (add ids for controls that have none)
- Create: `src/components/AppConfig/AppConfig.inventory.test.tsx`

**Interfaces:**
- Consumes: `AppConfig` and its props.
- Produces: a test that fails if a form control disappears or appears twice across all seven sections.

- [ ] **Step 1: Write the inventory test**

For each tab id, click its group pill, then the tab, then collect every `input`, `select` and the ARIA switches inside the settings panel, by `data-testid`:

```tsx
const INVENTORY: Record<SettingsTab, string[]> = {
  display: [/* filled from the first run, see step 2 */],
  'agent-runtime': [],
  mcp: [],
  'service-graph': [],
  skills: [],
  workflows: [],
  prompts: [],
};

it.each(Object.entries(INVENTORY))('renders %s controls exactly once', async (tab, expected) => {
  await openSection(tab as SettingsTab);
  const rendered = [...document.querySelectorAll<HTMLElement>('[data-testid]')]
    .filter((el) => ['INPUT', 'SELECT', 'BUTTON'].includes(el.tagName) || el.getAttribute('role') === 'switch')
    .map((el) => el.dataset.testid!)
    .filter((id) => !id.includes('save') && !id.includes('refresh') && !id.includes('build'));
  expect([...new Set(rendered)].sort()).toEqual(expected.sort());
});
```

Exclude action buttons (Save, Refresh, Build, Add, Apply, Remove) from the inventory. The inventory covers form controls.

- [ ] **Step 2: Run it, record the current sets, then re-run**

Run: `npx jest src/components/AppConfig/AppConfig.inventory.test.tsx`
Expected first run: FAIL, showing the actual ids. Paste them into `INVENTORY`.
Expected second run: PASS, 7 cases.

Any control with no `data-testid` gets one in `testIds.ts` before the inventory is recorded, under the existing `appConfig` namespace.

- [ ] **Step 3: Commit**

```bash
git add src/components/testIds.ts src/components/AppConfig/AppConfig.inventory.test.tsx
git commit -m "test(config): pin the settings control inventory before the split"
```

---

### Task 5: Save in place, no reload

**Files:**
- Modify: `src/components/AppConfig/AppConfig.tsx:642-651` (`saveAndReload`), `:1025-1190` (the six handlers), `:2059-2068` (`updatePluginAndReload`)
- Create: `src/services/pluginSettingsClient.ts`
- Modify: `src/components/AppConfig/AppConfig.test.tsx`

**Interfaces:**
- Consumes: `setPluginSettings` from Task 1.
- Produces:
  ```ts
  // pluginSettingsClient.ts
  export interface PluginSettingsResponse {
    jsonData?: AppPluginSettings;
    secureJsonFields?: Record<string, boolean>;
  }
  export function fetchPluginSettings(pluginId: string): Promise<PluginSettingsResponse>;
  ```
  In `AppConfig`: `saveSection(tab: SettingsTab, jsonData: AppPluginSettings)`, and `saveStates: Record<SettingsTab, SectionSaveState>` for the sections.

- [ ] **Step 1: Write the failing tests**

Add to `AppConfig.test.tsx`, using the existing `mockFetch` harness:

```tsx
it('saves without reloading the window', async () => {
  const reload = jest.fn();
  Object.defineProperty(window, 'location', { value: { ...window.location, reload }, writable: true });
  mockFetch.mockImplementation(({ method }: FetchOptions) =>
    of(method === 'POST' ? { ok: true } : { jsonData: { kioskModeEnabled: true }, secureJsonFields: {} })
  );
  await openSection('display');
  fireEvent.click(screen.getByLabelText(/kiosk mode/i));
  fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
  await waitFor(() => expect(screen.getByText(/saved/i)).toBeInTheDocument());
  expect(reload).not.toHaveBeenCalled();
  expect(getPluginSettings().kioskModeEnabled).toBe(true);
});

it('keeps unsaved edits in another section after a save', async () => { /* edit MCP server name, save Display, return to MCP, assert the name is still there and dirty */ });

it('keeps the values and the dirty marker when the write fails', async () => { /* mockFetch rejects the POST; assert the Alert, the value and the marker */ });

it('replaces secureJsonFields from the re-read after a save', async () => { /* POST resolves; GET returns secureJsonFields without the deleted key; assert the header row reads as unsaved */ });
```

- [ ] **Step 2: Run the tests and confirm they fail**

Run: `npx jest src/components/AppConfig/AppConfig.test.tsx -t "saves without reloading"`
Expected: FAIL — the window reloads, so the assertion on `reload` fails.

- [ ] **Step 3: Replace the save path**

Delete `updatePluginAndReload` and `saveAndReload`. Add:

```ts
async function saveSection(tab: SettingsTab, jsonData: AppPluginSettings): Promise<void> {
  setSaveState(tab, { status: 'saving' });
  try {
    await updatePlugin(plugin.meta.id, { enabled, pinned, jsonData });
  } catch (err) {
    setSaveState(tab, { status: 'error', error: messageOf(err) });
    return;
  }
  setPluginSettings(jsonData);
  setSavedJsonData(jsonData);
  try {
    const fresh = await fetchPluginSettings(plugin.meta.id);
    if (fresh.jsonData) {
      setPluginSettings(fresh.jsonData);
      setSavedJsonData(fresh.jsonData);
    }
    if (fresh.secureJsonFields) {
      setSecureJsonFields(fresh.secureJsonFields);
    }
  } catch {
    // The write succeeded. The next mount re-reads.
  }
  setSaveState(tab, { status: 'saved' });
  window.setTimeout(() => setSaveState(tab, { status: 'idle' }), 3000);
}
```

Each of the six handlers calls `void saveSection('<tab>', nextJsonData)`. `fetchPluginSettings` performs `getBackendSrv().fetch({ url: '/api/plugins/<id>/settings', method: 'GET' })` and returns the response data.

- [ ] **Step 4: Run the four tests and confirm they pass**

Run: `npx jest src/components/AppConfig/AppConfig.test.tsx`
Expected: PASS. Existing save tests may need the GET branch in their mocks.

- [ ] **Step 5: Commit**

```bash
git add src/components/AppConfig/AppConfig.tsx src/services/pluginSettingsClient.ts src/components/AppConfig/AppConfig.test.tsx
git commit -m "feat(config): save settings in place without reloading the page"
```

---

### Task 6: Extract Display and Runtime

**Files:**
- Create: `src/components/AppConfig/sections/DisplaySection.tsx`
- Create: `src/components/AppConfig/sections/RuntimeSection.tsx`
- Modify: `src/components/AppConfig/AppConfig.tsx:1253-1277`, `:1278-1385`, `:1772-1813`
- Modify: `src/components/Settings/settingsTabs.ts`
- Modify: `specs/retro/123-app-shell/spec.md:149` (storage table row and `Last verified`)
- Test: `src/components/AppConfig/sections/DisplaySection.test.tsx`
- Test: `src/components/AppConfig/sections/RuntimeSection.test.tsx`

**Interfaces:**
- Consumes: `SectionSaveState` (Task 3), `SettingsCard`, `SectionSaveBar`.
- Produces:
  ```ts
  interface DisplaySectionProps {
    kioskModeEnabled: boolean;
    chatPanelPosition: 'left' | 'right';
    onChange: (patch: Partial<SettingsFormState>) => void;
    save: SectionSaveState;
  }
  interface RuntimeSectionProps {
    approvalPolicy: string;
    maxParallelToolCalls: number;
    agentEvalCaptureEnabled: boolean;
    maxTotalTokens: number;
    maxTotalTokensError?: string;
    toolSearchMode: string;
    toolSearchBudgetTokens: number;
    toolSearchAlwaysInclude: string;
    toolSearchInvalid: boolean;
    onChange: (patch: Partial<SettingsFormState>) => void;
    save: SectionSaveState;
  }
  ```

- [ ] **Step 1: Write the failing tests**

```tsx
// DisplaySection.test.tsx
it('renders two fields and no section heading', () => {
  render(<DisplaySection kioskModeEnabled chatPanelPosition="right" onChange={jest.fn()} save={base} />);
  expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  expect(screen.getByLabelText(/kiosk mode/i)).toBeInTheDocument();
  expect(screen.getByText(/chat panel position/i)).toBeInTheDocument();
});

// RuntimeSection.test.tsx
it('holds the token budget and the runtime controls', () => {
  render(<RuntimeSection {...runtimeProps} />);
  expect(screen.getByLabelText(/max total tokens/i)).toBeInTheDocument();
  expect(screen.getByText(/approval policy/i)).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: /tool discovery/i })).toBeInTheDocument();
});
```

- [ ] **Step 2: Run and confirm they fail**

Run: `npx jest src/components/AppConfig/sections`
Expected: FAIL — modules not found.

- [ ] **Step 3: Create the sections and rewire AppConfig**

In `settingsTabs.ts`, rename `general` to id `display` with label `'Display'`, and set `agent-runtime` to label `'Runtime'`. Add `LEGACY_TAB_IDS: Record<string, SettingsTab> = { general: 'display' }` and apply it in `getInitialSettingsTab` to both the hash and the stored value before `isSettingsTab`.

`DisplaySection` renders one `SettingsCard` with no title (the tab is the title), a one-sentence description, the Kiosk switch and the Chat Panel Position radio group, then `SectionSaveBar`.

`RuntimeSection` renders `SettingsCard title="Approval and execution"` (approval policy, max parallel tool calls, capture eval traces, Max Total Tokens), `SettingsCard title="Tool discovery"` (mode, threshold, always include), then `SectionSaveBar`.

In `AppConfig.tsx`, replace the three `activeTab` blocks with `<DisplaySection … />` and `<RuntimeSection … />`. Delete the `FieldSet label="LLM Settings"` and `FieldSet label="Agent Runtime"` wrappers. `onChange` merges the patch into the existing `state`.

- [ ] **Step 4: Run the section tests, the inventory test and the AppConfig suite**

Run: `npx jest src/components/AppConfig`
Expected: PASS. The inventory moves `maxTotalTokens` from `display` to `agent-runtime`; update `INVENTORY` for that single move.

- [ ] **Step 5: Verify the active section survives the rename (Review Focus 5)**

Add to `AppConfig.test.tsx`: set `window.location.hash = '#display'`, render, assert the Display tab is active and its heading renders once. Repeat for `#agent-runtime`, and for the legacy `#general`, which must also open Display.

- [ ] **Step 6: Update the retro-spec row**

In `specs/retro/123-app-shell/spec.md:149`, set the `sessionStorage` fallback to `display`. Bump `Last verified` on line 5 to the commit that lands this task. Run `node scripts/verify-retro-specs.mjs`.

- [ ] **Step 7: Commit**

```bash
git add src/components/AppConfig/sections src/components/AppConfig/AppConfig.tsx src/components/Settings/settingsTabs.ts src/components/AppConfig/AppConfig.test.tsx specs/retro/123-app-shell/spec.md
git commit -m "refactor(config): split Display and Runtime into sections"
```

---

### Task 7: Extract MCP servers

**Files:**
- Create: `src/components/AppConfig/sections/MCPServersSection.tsx`
- Create: `src/components/AppConfig/sections/MCPServerCard.tsx`
- Modify: `src/components/AppConfig/AppConfig.tsx:1388-1727`
- Modify: `src/components/Settings/settingsTabs.ts`
- Test: `src/components/AppConfig/sections/MCPServersSection.test.tsx`

**Interfaces:**
- Consumes: `SettingsCard`, `SectionSaveBar`, `SectionSaveState`.
- Produces: `MCPServersSectionProps` with `servers`, `builtIn` state, `localEndpoint` state, `validationError`, `onChange`, `onServersChange`, `save`.

- [ ] **Step 1: Write the failing tests**

```tsx
it('renders one card per concern and no section heading', () => {
  render(<MCPServersSection {...props} />);
  expect(screen.queryByRole('heading', { name: /mcp servers/i })).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: /built-in grafana mcp/i })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: /local grafana endpoint/i })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: /external servers/i })).toBeInTheDocument();
});

it('explains the empty state and offers the action', () => {
  render(<MCPServersSection {...props} servers={[]} />);
  expect(screen.getByText(/no external mcp servers/i)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /add mcp server/i })).toBeInTheDocument();
});
```

- [ ] **Step 2: Run and confirm they fail**

Run: `npx jest src/components/AppConfig/sections/MCPServersSection.test.tsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Extract the section**

Move the server list, header editor, secret handling and validation markup into `MCPServersSection`, with one `MCPServerCard` per server. Keep every `data-testid` and every handler name. Three cards: Built-in Grafana MCP, Local Grafana endpoint, External servers. Change the `mcp` label to `'MCP servers'`.

- [ ] **Step 4: Run the tests and the AppConfig suite**

Run: `npx jest src/components/AppConfig`
Expected: PASS, including the existing MCP tests, which now render through the section.

- [ ] **Step 5: Commit**

```bash
git add src/components/AppConfig/sections src/components/AppConfig/AppConfig.tsx src/components/Settings/settingsTabs.ts
git commit -m "refactor(config): split MCP servers into a section with cards"
```

---

### Task 8: Extract Service graph

**Files:**
- Create: `src/components/AppConfig/sections/ServiceGraphSection.tsx`
- Modify: `src/components/AppConfig/AppConfig.tsx:1814-2057`
- Test: `src/components/AppConfig/sections/ServiceGraphSection.test.tsx`

**Interfaces:**
- Produces: `ServiceGraphSectionProps` with the scan interval, node and edge limits, retention values, Graphiti status, `onChange`, and the action callbacks `onRefresh`, `onBuild`, plus `save`.

- [ ] **Step 1: Write the failing tests**

```tsx
it('renders the scan card, the retention card and the status', () => {
  render(<ServiceGraphSection {...props} />);
  expect(screen.queryByRole('heading', { name: /service graph/i })).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: /scan and limits/i })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: /knowledge graph retention/i })).toBeInTheDocument();
  expect(screen.getByText(/graphiti connection status/i)).toBeInTheDocument();
});

it('keeps the three actions reachable', () => {
  render(<ServiceGraphSection {...props} />);
  expect(screen.getByRole('button', { name: /save/i })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /refresh/i })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /build knowledge graph/i })).toBeInTheDocument();
});
```

- [ ] **Step 2: Run and confirm they fail**

Run: `npx jest src/components/AppConfig/sections/ServiceGraphSection.test.tsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Extract the section**

Two `SettingsCard`s: **Scan and limits** (auto-scan interval, max nodes, max edges) and **Knowledge graph retention** (auto-save sessions, session retention days, knowledge graph retention days). The Graphiti connection status stays a read-out inside the first card. `SectionSaveBar` plus the Refresh and Build actions sit in a shared row at the bottom.

- [ ] **Step 4: Run the tests and the AppConfig suite**

Run: `npx jest src/components/AppConfig`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/AppConfig/sections src/components/AppConfig/AppConfig.tsx
git commit -m "refactor(config): split Service Graph into a section with cards"
```

---

### Task 9: Action-driven sections

**Files:**
- Modify: `src/components/AppConfig/AppConfig.tsx:1728-1771`
- Modify: `src/components/AppConfig/SkillsTab.tsx:139`
- Modify: `src/components/Settings/settingsTabs.ts`
- Test: `src/components/AppConfig/AppConfig.test.tsx`

**Interfaces:**
- Produces: the three action-driven sections render no shell Save and no duplicate heading.

- [ ] **Step 1: Write the failing test**

```tsx
it.each(['skills', 'workflows', 'prompts'] as const)(
  'renders %s without repeating the tab label as a heading',
  async (tab) => {
    await openSection(tab);
    const activeLabel = SETTINGS_TABS.find((t) => t.id === tab)!.label;
    expect(screen.queryByRole('heading', { name: activeLabel })).not.toBeInTheDocument();
  }
);
```

- [ ] **Step 2: Run and confirm it fails**

Run: `npx jest src/components/AppConfig/AppConfig.test.tsx -t "without repeating"`
Expected: FAIL for `skills` (its `FieldSet` legend is "Skills").

- [ ] **Step 3: Remove the duplicate legends and set the last label**

- `SkillsTab.tsx`: replace `<FieldSet label="Skills" data-testid={…}>` with a plain `div` that keeps the `data-testid` and the description paragraph.
- `AppConfig.tsx`: replace `<FieldSet label="Prompt Templates">` with a plain `div` that keeps the description and `PromptEditor`.
- Change the `prompts` label to `'System prompt'`.
- Workflows keeps its own empty-state copy (`Workflows.tsx:553`).

- [ ] **Step 4: Run the tests and the full AppConfig suite**

Run: `npx jest src/components/AppConfig`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/AppConfig src/components/Settings/settingsTabs.ts
git commit -m "refactor(config): drop the duplicate section headings"
```

---

### Task 10: Final verification

**Files:**
- Modify: none unless a check fails.

- [ ] **Step 1: Prove the reload is gone**

Run: `grep -rn "location.reload\|updatePluginAndReload\|saveAndReload" src/components/AppConfig src/services`
Expected: no match.

- [ ] **Step 2: Prove the shell holds no section fields**

Run: `grep -c "<Field" src/components/AppConfig/AppConfig.tsx`
Expected: `0`. (`activeTab ===` remains only for the tab switch and two effects.)

- [ ] **Step 3: Run every gate**

```bash
npm run typecheck
npx jest src/components/AppConfig src/components/App src/services
npm run lint:standards
go build ./...
go test ./pkg/... -count=1
```

Expected: all exit 0.

- [ ] **Step 4: Look at the page**

Start the local stack (`docker compose -f docker-compose.dev.yaml up -d`), open `/plugins/consensys-asko11y-app`, and check each section: one heading, cards aligned, Save at the section end, no reload on save, confirmation visible.

- [ ] **Step 5: Commit any fix the browser check finds**

```bash
git add -A src
git commit -m "fix(config): align the settings cards after the browser check"
```
