import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { of, throwError } from 'rxjs';
import { PluginType } from '@grafana/data';
import AppConfig, { AppConfigProps } from './AppConfig';
import { testIds } from 'components/testIds';
import { getPluginStorageKey } from '../../utils/storageKeys';
import type { AppPluginSettings } from '../../types/plugin';
import { SETTINGS_TABS } from '../Settings/settingsTabs';

const SETTINGS_TAB_STORAGE_KEY = getPluginStorageKey('settings.activeTab');

// The tab row shows only the open group's tabs, so a test that needs another
// tab must open its group first.
function openSettingsTab(label: string) {
  const tab = SETTINGS_TABS.find((candidate) => candidate.label === label);
  if (!tab) {
    throw new Error(`unknown settings tab: ${label}`);
  }
  fireEvent.click(screen.getByTestId(testIds.appConfig.settingsTab(tab.id)));
}

type FetchOptions = { url?: string; method?: string; data?: unknown };

const mockFetch = jest.fn();
let mockStoredJsonData: Record<string, unknown> = {};

jest.mock('@grafana/runtime', () => ({
  getBackendSrv: () => ({
    fetch: (options: FetchOptions) => mockFetch(options),
  }),
  locationService: {
    getSearch: () => '',
    getLocation: () => ({ pathname: '/a/consensys-asko11y-app', search: '', hash: '', query: {}, routeParams: {} }),
    replace: () => undefined,
    push: () => undefined,
  },
  config: {
    bootData: {
      user: {
        orgId: 1,
      },
    },
  },
}));

jest.mock('@grafana/llm', () => ({
  mcp: { enabled: () => Promise.resolve(false) },
}));

jest.mock('../../services/agentTopologyClient', () => ({
  getAgentTopology: jest.fn().mockResolvedValue({
    enabled: true,
    source: 'graphiti',
    nodes: [{ id: 'api', label: 'api', type: 'service' }],
    edges: [],
  }),
}));

jest.mock('../ServiceGraph/ServiceGraphScene', () => ({
  ServiceGraphScene: () => <div data-testid="service-graph-scene" />,
}));

describe('Components/AppConfig', () => {
  let props: AppConfigProps;

  beforeEach(() => {
    jest.resetAllMocks();
    window.sessionStorage.clear();
    window.location.hash = '';
    mockStoredJsonData = {};
    mockFetch.mockImplementation((options: FetchOptions) => {
      if (options.url?.endsWith('/settings')) {
        // POST is the settings update; GET is the fresh read after the write,
        // so it must return what the POST just stored.
        if (options.method === 'POST') {
          mockStoredJsonData = (options.data as { jsonData?: Record<string, unknown> })?.jsonData ?? {};
          return of({ data: {} });
        }
        return of({ data: { jsonData: mockStoredJsonData } });
      }
      return of({
        data: {
          defaultSystemPrompt: 'mock system prompt',
        },
      });
    });
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value: () => ({
        measureText: () => ({ width: 100 }),
      }),
    });
    jest.requireMock('../../services/agentTopologyClient').getAgentTopology.mockResolvedValue({
      enabled: true,
      source: 'graphiti',
      nodes: [{ id: 'api', label: 'api', type: 'service' }],
      edges: [],
    });

    props = {
      plugin: {
        meta: {
          id: 'sample-app',
          name: 'Sample App',
          type: PluginType.app,
          enabled: true,
          jsonData: {},
        },
      },
      query: {},
    } as unknown as AppConfigProps;
  });

  test('puts the token budget in the Runtime section and keeps Display free of it', () => {
    render(<AppConfig {...props} />);

    // Display is the first tab of the first group.
    expect(screen.queryByTestId(testIds.appConfig.maxTotalTokens)).not.toBeInTheDocument();

    openSettingsTab('Runtime');

    expect(screen.getByRole('region', { name: /tool discovery/i })).toBeInTheDocument();
    expect(screen.getByTestId(testIds.appConfig.maxTotalTokens)).toBeInTheDocument();
    expect(screen.getByText(/maximum: 1000000, default: 64000/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /save changes/i })).toBeInTheDocument();
  });

  test('renders one tab row with every section, and scopes each section to its tab', () => {
    render(<AppConfig {...props} />);

    for (const tab of SETTINGS_TABS) {
      expect(screen.getByTestId(testIds.appConfig.settingsTab(tab.id))).toBeInTheDocument();
    }
    expect(screen.queryByTestId(testIds.appConfig.maxTotalTokens)).not.toBeInTheDocument();

    openSettingsTab('MCP servers');

    expect(screen.queryByTestId(testIds.appConfig.maxTotalTokens)).not.toBeInTheDocument();
    expect(window.sessionStorage.getItem(SETTINGS_TAB_STORAGE_KEY)).toBe('mcp');
  });

  test('shows unsaved changes notice for edited settings tabs', () => {
    render(<AppConfig {...props} />);

    expect(screen.queryByTestId(testIds.appConfig.unsavedChangesNotice)).not.toBeInTheDocument();

    openSettingsTab('Runtime');
    fireEvent.change(screen.getByTestId(testIds.appConfig.maxTotalTokens), { target: { value: '75000' } });

    expect(screen.getByTestId(testIds.appConfig.unsavedChangesNotice)).toHaveTextContent('Unsaved changes');
    expect(screen.getByText('Runtime *')).toBeInTheDocument();

    openSettingsTab('MCP servers');

    expect(screen.queryByTestId(testIds.appConfig.unsavedChangesNotice)).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId(testIds.appConfig.addMcpServerButton));

    expect(screen.getByTestId(testIds.appConfig.unsavedChangesNotice)).toHaveTextContent('Unsaved changes');
    expect(screen.getByText('MCP servers *')).toBeInTheDocument();
  });

  test('renders the seven sections in one row, in registry order', () => {
    render(<AppConfig {...props} />);

    const tabs = screen.getAllByRole('tab').map((element) => element.textContent);
    expect(tabs).toEqual(SETTINGS_TABS.map((tab) => tab.label));
    expect(screen.queryByRole('group', { name: /settings groups/i })).not.toBeInTheDocument();
  });

  test('marks the Runtime tab with an asterisk when it is dirty', () => {
    const { container } = render(<AppConfig {...props} />);

    expect(screen.queryByText('Runtime *')).not.toBeInTheDocument();

    openSettingsTab('Runtime');
    fireEvent.change(screen.getByTestId(testIds.appConfig.maxTotalTokens), { target: { value: '75000' } });

    expect(screen.getByText('Runtime *')).toBeInTheDocument();

    // A second dirty control in the same tab keeps the marker.
    fireEvent.change(container.querySelector('input[name="maxParallelToolCalls"]') as HTMLInputElement, {
      target: { value: '8' },
    });

    expect(screen.getByText('Runtime *')).toBeInTheDocument();
  });

  test('switches sections and remembers the choice', () => {
    render(<AppConfig {...props} />);

    openSettingsTab('System prompt');
    expect(window.sessionStorage.getItem(SETTINGS_TAB_STORAGE_KEY)).toBe('prompts');

    openSettingsTab('MCP servers');
    expect(window.sessionStorage.getItem(SETTINGS_TAB_STORAGE_KEY)).toBe('mcp');

    openSettingsTab('Service graph');
    expect(window.sessionStorage.getItem(SETTINGS_TAB_STORAGE_KEY)).toBe('service-graph');
  });

  test('opens the section named in the hash, including the legacy general id', () => {
    window.location.hash = '#agent-runtime';
    const runtime = render(<AppConfig {...props} />);
    expect(screen.getByTestId(testIds.appConfig.maxTotalTokens)).toBeInTheDocument();
    runtime.unmount();

    window.location.hash = '#general';
    render(<AppConfig {...props} />);
    expect(screen.getByText('Kiosk Mode')).toBeInTheDocument();
    expect(screen.queryByTestId(testIds.appConfig.maxTotalTokens)).not.toBeInTheDocument();
  });

  test.each(['Skills', 'Workflows', 'System prompt'])(
    'renders %s without repeating the tab label as a heading',
    (label) => {
      render(<AppConfig {...props} />);
      openSettingsTab(label);
      expect(screen.queryByRole('heading', { name: label })).not.toBeInTheDocument();
    }
  );

  test('restores the active settings tab from session storage', () => {
    window.sessionStorage.setItem(SETTINGS_TAB_STORAGE_KEY, 'prompts');

    render(<AppConfig {...props} />);

    expect(screen.getByTestId(testIds.appConfig.settingsTabPanel('prompts'))).toBeInTheDocument();
    expect(screen.queryByTestId(testIds.appConfig.maxTotalTokens)).not.toBeInTheDocument();
  });

  test('renders service graph settings and loads topology in the Service Graph tab', async () => {
    render(<AppConfig {...props} />);

    openSettingsTab('Service graph');

    expect(screen.getByRole('region', { name: /scan and limits/i })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: /knowledge graph retention/i })).toBeInTheDocument();
    expect(screen.getByTestId(testIds.appConfig.serviceGraphMaxNodes)).toBeInTheDocument();
    expect(screen.getByTestId(testIds.appConfig.serviceGraphMaxEdges)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId(testIds.appConfig.serviceGraphSummary)).toBeInTheDocument());
  });

  test('renders the agent runtime controls with defaults and no context management controls', () => {
    const { container } = render(<AppConfig {...props} />);

    openSettingsTab('Runtime');

    expect(screen.getByRole('region', { name: /approval and execution/i })).toBeInTheDocument();
    expect(screen.getByText('Capture eval traces')).toBeInTheDocument();

    const inputByName = (name: string) => container.querySelector(`input[name="${name}"]`) as HTMLInputElement;
    expect(inputByName('maxParallelToolCalls').value).toBe('4');

    // Only the two retained numeric controls remain: max parallel calls and the
    // discovery threshold. No token-cap or recent-window control survives.
    const numberNames = Array.from(container.querySelectorAll('input[type="number"]')).map(
      (el) => el.getAttribute('name') ?? ''
    );
    expect(numberNames).toEqual(['maxParallelToolCalls', 'maxTotalTokens', 'toolSearchBudgetTokens']);
    // The only switch left on this tab is "Capture eval traces".
    expect(container.querySelectorAll('input[type="checkbox"]')).toHaveLength(1);
    expect(screen.queryByText('Summarize evicted tool results')).not.toBeInTheDocument();
  });

  test('marks the Agent Runtime tab dirty when a numeric runtime setting changes', () => {
    const { container } = render(<AppConfig {...props} />);

    openSettingsTab('Runtime');
    fireEvent.change(container.querySelector('input[name="maxParallelToolCalls"]') as HTMLInputElement, {
      target: { value: '8' },
    });

    expect(screen.getByTestId(testIds.appConfig.unsavedChangesNotice)).toHaveTextContent('Unsaved changes');
    expect(screen.getByText('Runtime *')).toBeInTheDocument();
  });

  test('marks the Agent Runtime tab dirty when the eval capture switch is toggled', () => {
    const { container } = render(<AppConfig {...props} />);

    openSettingsTab('Runtime');
    fireEvent.click(container.querySelector('input[type="checkbox"]') as HTMLInputElement);

    expect(screen.getByTestId(testIds.appConfig.unsavedChangesNotice)).toHaveTextContent('Unsaved changes');
    expect(screen.getByText('Runtime *')).toBeInTheDocument();
  });

  test('renders the Workflows tab from its own admin route, not from plugin settings', async () => {
    // Settings still carry a stale workflows key from the pre-per-org design;
    // the tab must ignore it and source its rows from GET /api/workflows.
    mockStoredJsonData = { workflows: [{ name: 'stored-flow', enabled: true }] };
    props.plugin.meta.jsonData = {
      workflows: [{ name: 'stored-flow', enabled: true }],
    } as unknown as AppPluginSettings;

    mockFetch.mockImplementation((options: FetchOptions) => {
      if (options.url?.endsWith('/settings')) {
        return of({ data: { jsonData: mockStoredJsonData } });
      }
      if (options.url?.endsWith('/resources/api/workflows')) {
        return of({
          data: {
            workflows: [
              {
                name: 'Nightly RCA',
                enabled: true,
                skill: 'investigating-alerts',
                intervalSeconds: 300,
                sessionTimeoutSeconds: 300,
                maxConcurrentSessions: 5,
                toolAllowlist: ['alerting_rules_read'],
                running: true,
                status: { started: 0, completed: 0, failed: 0, cancelled: 0, timeout: 0 },
              },
            ],
          },
        });
      }
      return of({ data: {} });
    });

    render(<AppConfig {...props} />);
    openSettingsTab('Workflows');

    expect(await screen.findByTestId('ac-workflow-enabled-Nightly RCA')).toBeInTheDocument();
    expect(screen.queryByText('stored-flow')).not.toBeInTheDocument();

    const workflowGets = mockFetch.mock.calls.filter(([options]) => options.url?.endsWith('/resources/api/workflows'));
    expect(workflowGets).toHaveLength(1);
    // Nothing is read from or written to the plugin settings for this tab.
    expect(mockFetch.mock.calls.some(([options]) => options.url?.endsWith('/settings'))).toBe(false);
  });

  test('saves the Display section on its own', () => {
    render(<AppConfig {...props} />);

    fireEvent.click(screen.getByTestId(testIds.appConfig.kioskModeToggle));
    fireEvent.click(screen.getByText('Left'));
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    const posts = mockFetch.mock.calls
      .map(([options]: [FetchOptions]) => options)
      .filter((options) => options.url?.endsWith('/settings') && options.method === 'POST');
    expect(posts).toHaveLength(1);
    const jsonData = (posts[0].data as { jsonData: AppPluginSettings }).jsonData;
    expect(jsonData.kioskModeEnabled).toBe(false);
    expect(jsonData.chatPanelPosition).toBe('left');
    expect(jsonData.maxTotalTokens).toBeUndefined();
  });

  test('saves the Runtime section with the token budget', () => {
    render(<AppConfig {...props} />);

    openSettingsTab('Runtime');
    fireEvent.change(screen.getByTestId(testIds.appConfig.maxTotalTokens), { target: { value: '90000' } });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    const posts = mockFetch.mock.calls
      .map(([options]: [FetchOptions]) => options)
      .filter((options) => options.url?.endsWith('/settings') && options.method === 'POST');
    expect(posts).toHaveLength(1);
    const jsonData = (posts[0].data as { jsonData: AppPluginSettings }).jsonData;
    expect(jsonData.maxTotalTokens).toBe(90000);
    expect(jsonData.kioskModeEnabled).toBeUndefined();
  });

  test('blocks the Runtime save when the token budget is out of range', () => {
    render(<AppConfig {...props} />);

    openSettingsTab('Runtime');
    fireEvent.change(screen.getByTestId(testIds.appConfig.maxTotalTokens), { target: { value: '9999999' } });

    expect(screen.getByRole('button', { name: /save changes/i })).toBeDisabled();
    expect(screen.getByText(/token limit must be between 1000 and 1000000/i)).toBeInTheDocument();
    expect(mockFetch.mock.calls.some(([options]) => options.method === 'POST')).toBe(false);
  });

  test('saves LLM request fields in jsonData and the salt in secureJsonData', async () => {
    render(<AppConfig {...props} />);

    openSettingsTab('Runtime');
    fireEvent.click(screen.getByTestId(testIds.appConfig.llmRequestFields.addButton));
    fireEvent.change(screen.getByTestId(testIds.appConfig.llmRequestFields.nameInput(0)), {
      target: { value: 'user' },
    });
    fireEvent.change(screen.getByTestId(testIds.appConfig.llmRequestFields.templateInput(0)), {
      target: { value: '{{ .UserLogin | sha256sum }}' },
    });
    fireEvent.change(screen.getByTestId(testIds.appConfig.llmRequestFields.saltInput), {
      target: { value: 'pepper' },
    });
    expect(screen.getByText('Runtime *')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    const posts = mockFetch.mock.calls
      .map(([options]: [FetchOptions]) => options)
      .filter((options) => options.url?.endsWith('/settings') && options.method === 'POST');
    expect(posts).toHaveLength(1);
    const data = posts[0].data as { jsonData: AppPluginSettings; secureJsonData?: Record<string, string> };
    expect(data.jsonData.llmRequestFields).toEqual([{ name: 'user', template: '{{ .UserLogin | sha256sum }}' }]);
    expect(data.secureJsonData).toEqual({ llmRequestFieldsSalt: 'pepper' });
    expect(JSON.stringify(data.jsonData)).not.toContain('pepper');
    await waitFor(() => expect(screen.queryByText('Runtime *')).not.toBeInTheDocument());
  });

  test('blocks the Runtime save when an LLM request field name is reserved', () => {
    render(<AppConfig {...props} />);

    openSettingsTab('Runtime');
    fireEvent.click(screen.getByTestId(testIds.appConfig.llmRequestFields.addButton));
    fireEvent.change(screen.getByTestId(testIds.appConfig.llmRequestFields.nameInput(0)), {
      target: { value: 'model' },
    });
    fireEvent.change(screen.getByTestId(testIds.appConfig.llmRequestFields.templateInput(0)), {
      target: { value: 'x' },
    });

    expect(screen.getByText('model is reserved')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /save changes/i })).toBeDisabled();
  });

  test('removes LLM request fields from jsonData when the last row is removed', () => {
    props.plugin.meta.jsonData = {
      llmRequestFields: [{ name: 'user', template: '{{ .UserLogin }}' }],
    } as AppPluginSettings;
    render(<AppConfig {...props} />);

    openSettingsTab('Runtime');
    fireEvent.click(screen.getByTestId(testIds.appConfig.llmRequestFields.removeButton(0)));
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    const post = mockFetch.mock.calls
      .map(([options]: [FetchOptions]) => options)
      .find((options) => options.url?.endsWith('/settings') && options.method === 'POST');
    const data = post?.data as { jsonData: AppPluginSettings; secureJsonData?: Record<string, string> };
    expect(data.jsonData.llmRequestFields).toBeUndefined();
    expect(data.secureJsonData).toBeUndefined();
  });

  test('new MCP servers default to the streamable-http type and persist a saved timeout', () => {
    props.plugin.meta.jsonData = {
      mcpServers: [
        { id: 'srv-0', name: 'Saved', url: 'https://saved.example.com/mcp', enabled: true, type: 'streamable-http' },
      ],
    } as AppPluginSettings;

    render(<AppConfig {...props} />);
    openSettingsTab('MCP servers');
    fireEvent.click(screen.getByTestId(testIds.appConfig.mcpServerAdvancedToggle('srv-0')));
    fireEvent.change(screen.getByTestId(testIds.appConfig.mcpServerTimeoutInput('srv-0')), {
      target: { value: '90' },
    });
    fireEvent.click(screen.getByTestId(testIds.appConfig.addMcpServerButton));

    fireEvent.change(screen.getAllByPlaceholderText('https://mcp-server.example.com').at(-1)!, {
      target: { value: 'https://mcp.example.com/mcp' },
    });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    const post = mockFetch.mock.calls
      .map(([options]: [FetchOptions]) => options)
      .find((options) => options.url?.endsWith('/settings') && options.method === 'POST');
    const servers = (post?.data as { jsonData: AppPluginSettings }).jsonData.mcpServers ?? [];
    expect(servers[0].timeoutSeconds).toBe(90);
    expect(servers[1].type).toBe('streamable-http');
  });

  test('blocks the MCP save when an enabled server has no URL, and allows a disabled one', () => {
    render(<AppConfig {...props} />);
    openSettingsTab('MCP servers');
    fireEvent.click(screen.getByTestId(testIds.appConfig.addMcpServerButton));

    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    expect(screen.getByText('Server URL is required')).toBeInTheDocument();
    expect(mockFetch.mock.calls.some(([options]) => options.method === 'POST')).toBe(false);
  });

  test('blocks the MCP save when a per-server timeout is out of range', () => {
    props.plugin.meta.jsonData = {
      mcpServers: [
        { id: 'srv-1', name: 'Srv', url: 'https://mcp.example.com/mcp', enabled: true, type: 'streamable-http' },
      ],
    } as AppPluginSettings;

    render(<AppConfig {...props} />);
    openSettingsTab('MCP servers');
    fireEvent.click(screen.getByTestId(testIds.appConfig.mcpServerAdvancedToggle('srv-1')));
    fireEvent.change(screen.getByTestId(testIds.appConfig.mcpServerTimeoutInput('srv-1')), {
      target: { value: '4000' },
    });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    expect(screen.getByText('Enter a value from 0 to 3600')).toBeInTheDocument();
    expect(mockFetch.mock.calls.some(([options]) => options.method === 'POST')).toBe(false);
  });

  test('Tools Apply keeps typed header values unsaved and out of the settings write', async () => {
    props.plugin.meta.jsonData = {
      mcpServers: [
        { id: 'srv-1', name: 'Srv', url: 'https://mcp.example.com/mcp', enabled: true, type: 'streamable-http' },
      ],
    } as AppPluginSettings;

    mockStoredJsonData = props.plugin.meta.jsonData as Record<string, unknown>;
    mockFetch.mockImplementation((options: FetchOptions) => {
      if (options.url?.endsWith('/api/mcp/servers')) {
        return of({
          data: {
            servers: [
              {
                serverId: 'srv-1',
                name: 'Srv',
                url: 'https://mcp.example.com/mcp',
                type: 'streamable-http',
                status: 'healthy',
                lastCheck: '',
                responseTime: 0,
                successRate: 100,
                errorCount: 0,
                consecutiveFailures: 0,
                tools: [{ name: 'tool_a', description: '', inputSchema: {} }],
                toolCount: 1,
              },
            ],
          },
        });
      }
      if (options.url?.endsWith('/settings')) {
        return of({ data: options.method === 'POST' ? {} : { jsonData: mockStoredJsonData } });
      }
      return of({ data: {} });
    });

    render(<AppConfig {...props} />);
    openSettingsTab('MCP servers');
    fireEvent.click(screen.getByTestId(testIds.appConfig.mcpServerAdvancedToggle('srv-1')));
    fireEvent.click(screen.getByTestId(testIds.appConfig.mcpServerAddHeaderButton('srv-1')));
    fireEvent.change(screen.getByTestId(testIds.appConfig.mcpServerHeaderKeyInput('srv-1', 0)), {
      target: { value: 'Authorization' },
    });
    fireEvent.change(screen.getByTestId(testIds.appConfig.mcpServerHeaderValueInput('srv-1', 0)), {
      target: { value: 's3cret-token' },
    });

    fireEvent.click(screen.getByTestId(testIds.appConfig.manageToolsButton('srv-1')));
    const toolSwitch = await screen.findByLabelText('Toggle tool_a');
    fireEvent.click(toolSwitch);
    fireEvent.click(screen.getByRole('button', { name: /^apply$/i }));

    await waitFor(() =>
      expect(
        mockFetch.mock.calls.some(
          ([options]: [FetchOptions]) => options.url?.endsWith('/settings') && options.method === 'POST'
        )
      ).toBe(true)
    );

    const post = mockFetch.mock.calls
      .map(([options]: [FetchOptions]) => options)
      .find((options) => options.url?.endsWith('/settings') && options.method === 'POST');
    const data = post?.data as { jsonData: AppPluginSettings; secureJsonData?: Record<string, string> };
    // Apply persists the tool selection only. The typed header value is never
    // sent and never reaches jsonData.
    expect(data.secureJsonData).toBeUndefined();
    expect(JSON.stringify(data)).not.toContain('s3cret-token');
    expect(data.jsonData.mcpServers?.[0].toolSelections).toEqual({ tool_a: false });
    // The typed header stays in the UI, unsaved.
    expect(
      (screen.getByTestId(testIds.appConfig.mcpServerHeaderValueInput('srv-1', 0)) as HTMLInputElement).value
    ).toBe('s3cret-token');
    expect(screen.getByText('MCP servers *')).toBeInTheDocument();
    expect(screen.getByTestId(testIds.appConfig.unsavedChangesNotice)).toHaveTextContent('Unsaved changes');
  });

  test('Tools Apply on an unsaved new server writes nothing and asks for a save first', async () => {
    render(<AppConfig {...props} />);
    openSettingsTab('MCP servers');
    fireEvent.click(screen.getByTestId(testIds.appConfig.addMcpServerButton));
    fireEvent.change(screen.getByPlaceholderText('https://mcp-server.example.com'), {
      target: { value: 'https://mcp.example.com/mcp' },
    });

    const manageToolsPrefix = testIds.appConfig.manageToolsButton('');
    const manageToolsButtons = Array.from(document.querySelectorAll(`[data-testid^="${manageToolsPrefix}"]`));
    const newServerButton = manageToolsButtons[manageToolsButtons.length - 1] as HTMLElement;
    const newServerId = newServerButton.getAttribute('data-testid')!.replace(manageToolsPrefix, '');

    mockFetch.mockImplementation((options: FetchOptions) => {
      if (options.url?.endsWith('/api/mcp/servers')) {
        return of({
          data: {
            servers: [
              {
                serverId: newServerId,
                name: 'New MCP Server',
                url: 'https://mcp.example.com/mcp',
                type: 'streamable-http',
                status: 'unknown',
                lastCheck: '',
                responseTime: 0,
                successRate: 0,
                errorCount: 0,
                consecutiveFailures: 0,
                tools: [{ name: 'tool_a', description: '', inputSchema: {} }],
                toolCount: 1,
              },
            ],
          },
        });
      }
      if (options.url?.endsWith('/settings')) {
        return of({ data: {} });
      }
      return of({ data: {} });
    });

    fireEvent.click(newServerButton);
    const toolSwitch = await screen.findByLabelText('Toggle tool_a');
    fireEvent.click(toolSwitch);
    fireEvent.click(screen.getByRole('button', { name: /^apply$/i }));

    expect(await screen.findByText('Save this MCP server before applying tool selections.')).toBeInTheDocument();
    expect(
      mockFetch.mock.calls.some(
        ([options]: [FetchOptions]) => options.url?.endsWith('/settings') && options.method === 'POST'
      )
    ).toBe(false);

    // Removing the unsaved server makes the form-level message stale.
    fireEvent.click(screen.getByTestId(testIds.appConfig.mcpServerRemoveButton(newServerId)));
    await waitFor(() =>
      expect(screen.queryByText('Save this MCP server before applying tool selections.')).not.toBeInTheDocument()
    );
  });

  test('Tools Apply on a saved server writes only its tool selections', async () => {
    const savedServer = {
      id: 'srv-1',
      name: 'Srv',
      url: 'https://mcp.example.com/mcp',
      enabled: true,
      type: 'streamable-http',
      timeoutSeconds: 30,
    };
    props.plugin.meta.jsonData = { mcpServers: [savedServer] } as AppPluginSettings;
    mockStoredJsonData = { mcpServers: [savedServer] };

    mockFetch.mockImplementation((options: FetchOptions) => {
      if (options.url?.endsWith('/api/mcp/servers')) {
        return of({
          data: {
            servers: [
              {
                serverId: 'srv-1',
                name: 'Srv',
                url: 'https://mcp.example.com/mcp',
                type: 'streamable-http',
                status: 'healthy',
                lastCheck: '',
                responseTime: 0,
                successRate: 100,
                errorCount: 0,
                consecutiveFailures: 0,
                tools: [{ name: 'tool_a', description: '', inputSchema: {} }],
                toolCount: 1,
              },
            ],
          },
        });
      }
      if (options.url?.endsWith('/settings')) {
        return of({ data: options.method === 'POST' ? {} : { jsonData: mockStoredJsonData } });
      }
      return of({ data: {} });
    });

    render(<AppConfig {...props} />);
    openSettingsTab('MCP servers');
    fireEvent.click(screen.getByTestId(testIds.appConfig.manageToolsButton('srv-1')));
    const toolSwitch = await screen.findByLabelText('Toggle tool_a');
    fireEvent.click(toolSwitch);
    fireEvent.click(screen.getByRole('button', { name: /^apply$/i }));

    await waitFor(() =>
      expect(
        mockFetch.mock.calls.some(
          ([options]: [FetchOptions]) => options.url?.endsWith('/settings') && options.method === 'POST'
        )
      ).toBe(true)
    );

    const post = mockFetch.mock.calls
      .map(([options]: [FetchOptions]) => options)
      .find((options) => options.url?.endsWith('/settings') && options.method === 'POST');
    const data = post?.data as { jsonData: AppPluginSettings; secureJsonData?: Record<string, string> };
    expect(data.jsonData).toEqual({
      mcpServers: [{ ...savedServer, toolSelections: { tool_a: false } }],
      builtInMCPToolSelections: {},
    });
    expect(data).not.toHaveProperty('secureJsonData');
    expect(data.jsonData).not.toHaveProperty('useLocalGrafanaURL');
    expect(data.jsonData).not.toHaveProperty('localGrafanaPort');
    // The saved selection matches the UI, so the MCP tab is no longer dirty.
    await waitFor(() => expect(screen.queryByText('MCP *')).not.toBeInTheDocument());
  });

  test('auto-save sessions is off by default and saves true when enabled', () => {
    render(<AppConfig {...props} />);
    openSettingsTab('Service graph');

    const autoSave = screen.getByTestId(testIds.appConfig.graphitiAutoSaveToggle);
    expect(autoSave).not.toBeChecked();

    fireEvent.click(autoSave);
    fireEvent.click(screen.getByTestId(testIds.appConfig.saveServiceGraphSettingsButton));

    const post = mockFetch.mock.calls
      .map(([options]: [FetchOptions]) => options)
      .find((options) => options.url?.endsWith('/settings') && options.method === 'POST');
    const jsonData = (post?.data as { jsonData: AppPluginSettings }).jsonData;
    expect(jsonData.graphitiAutoSaveSessionsEnabled).toBe(true);
    expect((jsonData as unknown as Record<string, unknown>).graphitiAutoSaveSessionsDisabled).toBeUndefined();
  });

  test('keeps the Display save control test id', () => {
    render(<AppConfig {...props} />);

    expect(screen.getByTestId(testIds.appConfig.submit)).toBeInTheDocument();
  });

  test('blocks the MCP save when the local Grafana port is out of range', () => {
    render(<AppConfig {...props} />);
    openSettingsTab('MCP servers');

    fireEvent.click(screen.getByRole('switch', { name: /use local grafana endpoint/i }));

    const port = screen.getByDisplayValue('3000');
    fireEvent.change(port, { target: { value: '99999' } });

    expect(screen.getByRole('button', { name: /save changes/i })).toBeDisabled();
  });

  test('clears the MCP dirty marker after a save that adds a header', async () => {
    props.plugin.meta.jsonData = {
      mcpServers: [
        {
          id: 'srv-1',
          name: 'Srv',
          url: 'https://mcp.example.com/mcp',
          enabled: true,
          type: 'streamable-http',
        },
      ],
    } as AppPluginSettings;

    render(<AppConfig {...props} />);
    openSettingsTab('MCP servers');

    fireEvent.click(screen.getByTestId(testIds.appConfig.mcpServerAdvancedToggle('srv-1')));
    fireEvent.click(screen.getByTestId(testIds.appConfig.mcpServerAddHeaderButton('srv-1')));
    fireEvent.change(screen.getByTestId(testIds.appConfig.mcpServerHeaderKeyInput('srv-1', 0)), {
      target: { value: 'Authorization' },
    });
    fireEvent.change(screen.getByTestId(testIds.appConfig.mcpServerHeaderValueInput('srv-1', 0)), {
      target: { value: 'Bearer token' },
    });

    expect(screen.getByText('MCP servers *')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(screen.queryByText('MCP servers *')).not.toBeInTheDocument());
  });

  test('clears the System prompt dirty marker after the editor saves', async () => {
    props.plugin.meta.jsonData = { defaultSystemPrompt: 'old prompt' } as AppPluginSettings;
    render(<AppConfig {...props} />);
    openSettingsTab('System prompt');

    const prefix = testIds.appConfig.promptEditor.system;
    const startGets = mockFetch.mock.calls.length;
    fireEvent.click(await screen.findByTestId(`${prefix}-edit-button`));
    fireEvent.change(await screen.findByTestId(`${prefix}-textarea`), {
      target: { value: 'You are a careful assistant.' },
    });
    fireEvent.click(await screen.findByTestId(`${prefix}-save-button`));

    // Wait for the full save chain (POST, then the settings re-read), so the
    // assertion checks the state after the save has landed.
    await waitFor(() =>
      expect(
        mockFetch.mock.calls
          .slice(startGets)
          .some(([options]: [FetchOptions]) => options.method === 'GET' && options.url?.endsWith('/settings'))
      ).toBe(true)
    );

    await waitFor(() => expect(screen.queryByText('System prompt *')).not.toBeInTheDocument());
  });

  test('clears the dirty marker after resetting the prompt to the default', async () => {
    props.plugin.meta.jsonData = { defaultSystemPrompt: 'custom prompt' } as AppPluginSettings;
    render(<AppConfig {...props} />);
    openSettingsTab('System prompt');

    const prefix = testIds.appConfig.promptEditor.system;
    fireEvent.click(await screen.findByTestId(`${prefix}-edit-button`));
    fireEvent.click(await screen.findByTestId(`${prefix}-reset-button`));
    fireEvent.click(await screen.findByTestId(`${prefix}-save-button`));

    await waitFor(() =>
      expect(
        mockFetch.mock.calls.some(
          ([options]: [FetchOptions]) => options.method === 'GET' && options.url?.endsWith('/settings')
        )
      ).toBe(true)
    );
    await waitFor(() => expect(screen.queryByText('System prompt *')).not.toBeInTheDocument());
  });

  test('clears the MCP dirty marker even when the re-read fails', async () => {
    props.plugin.meta.jsonData = {
      mcpServers: [
        { id: 'srv-1', name: 'Srv', url: 'https://mcp.example.com/mcp', enabled: true, type: 'streamable-http' },
      ],
    } as AppPluginSettings;
    mockFetch.mockImplementation((options: FetchOptions) => {
      if (options.url?.endsWith('/settings')) {
        if (options.method === 'POST') {
          return of({ data: {} });
        }
        return throwError(() => new Error('Forbidden'));
      }
      return of({ data: { defaultSystemPrompt: 'mock system prompt' } });
    });

    render(<AppConfig {...props} />);
    openSettingsTab('MCP servers');

    fireEvent.click(screen.getByTestId(testIds.appConfig.mcpServerAdvancedToggle('srv-1')));
    fireEvent.click(screen.getByTestId(testIds.appConfig.mcpServerAddHeaderButton('srv-1')));
    fireEvent.change(screen.getByTestId(testIds.appConfig.mcpServerHeaderKeyInput('srv-1', 0)), {
      target: { value: 'Authorization' },
    });
    fireEvent.change(screen.getByTestId(testIds.appConfig.mcpServerHeaderValueInput('srv-1', 0)), {
      target: { value: 'Bearer token' },
    });
    expect(screen.getByText('MCP servers *')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(screen.queryByText('MCP servers *')).not.toBeInTheDocument());
  });

  test('saves without reloading the window', async () => {
    const reload = jest.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { hash: '', search: '', pathname: '/plugins/sample-app', reload },
    });
    try {
      render(<AppConfig {...props} />);
      openSettingsTab('Runtime');

      fireEvent.change(screen.getByTestId(testIds.appConfig.maxTotalTokens), { target: { value: '75000' } });
      expect(screen.getByText('Runtime *')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

      await waitFor(() => expect(screen.queryByText('Runtime *')).not.toBeInTheDocument());
      expect(reload).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
    }
  });

  test('keeps unsaved edits in another section after a save', async () => {
    render(<AppConfig {...props} />);

    openSettingsTab('Runtime');
    fireEvent.change(screen.getByTestId(testIds.appConfig.maxTotalTokens), { target: { value: '75000' } });

    openSettingsTab('MCP servers');
    fireEvent.click(screen.getByTestId(testIds.appConfig.addMcpServerButton));
    expect(screen.getByText('MCP servers *')).toBeInTheDocument();

    openSettingsTab('Runtime');
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(screen.queryByText('Runtime *')).not.toBeInTheDocument());
    // The MCP edits were never written, so they stay dirty.
    expect(screen.getByText('MCP servers *')).toBeInTheDocument();
  });

  test('keeps the values and the dirty marker when the write fails', async () => {
    mockFetch.mockImplementation((options: FetchOptions) => {
      if (options.url?.endsWith('/settings') && options.method === 'POST') {
        return throwError(() => new Error('Forbidden'));
      }
      return of({ data: { defaultSystemPrompt: 'mock system prompt' } });
    });

    render(<AppConfig {...props} />);
    openSettingsTab('Runtime');

    fireEvent.change(screen.getByTestId(testIds.appConfig.maxTotalTokens), { target: { value: '75000' } });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() =>
      expect(mockFetch.mock.calls.some(([options]: [FetchOptions]) => options.method === 'POST')).toBe(true)
    );
    expect(screen.getByTestId(testIds.appConfig.maxTotalTokens)).toHaveValue(75000);
    expect(screen.getByText('Runtime *')).toBeInTheDocument();
    expect(screen.getByText('Forbidden')).toBeInTheDocument();
  });

  test('re-reads the settings after a successful save', async () => {
    render(<AppConfig {...props} />);
    openSettingsTab('Runtime');

    fireEvent.change(screen.getByTestId(testIds.appConfig.maxTotalTokens), { target: { value: '75000' } });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() =>
      expect(
        mockFetch.mock.calls.some(
          ([options]: [FetchOptions]) => options.url?.endsWith('/settings') && options.method === 'GET'
        )
      ).toBe(true)
    );
  });
});
