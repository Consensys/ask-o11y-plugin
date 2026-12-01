import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { of } from 'rxjs';
import { PluginType } from '@grafana/data';
import AppConfig, { AppConfigProps } from './AppConfig';
import { testIds } from 'components/testIds';
import { SETTINGS_GROUPS, SETTINGS_TABS, type SettingsTab } from '../Settings/settingsTabs';

type FetchOptions = { url?: string; method?: string; data?: unknown };

const mockFetch = jest.fn();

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
  getAgentTopology: jest.fn().mockResolvedValue({ enabled: true, source: 'graphiti', nodes: [], edges: [] }),
}));

jest.mock('../ServiceGraph/ServiceGraphScene', () => ({
  ServiceGraphScene: () => <div data-testid="service-graph-scene" />,
}));

/**
 * The settings control inventory, recorded before the section split.
 *
 * Each entry is the visible label of a form control in that section. The
 * extraction must keep every label, so a dropped or duplicated control fails
 * here. Skills, Workflows and System prompt render no labelled form control in
 * this fixture; their own suites cover them.
 */
const INVENTORY: Record<SettingsTab, string[]> = {
  general: ['Kiosk Mode', 'Left', 'Max Total Tokens', 'Right'],
  'agent-runtime': [
    'Always include tools',
    'Auto',
    'Capture eval traces',
    'Discovery threshold (tokens)',
    'Gate writes and external actions',
    'Max parallel tool calls',
    'Mode',
    'Off',
    'Off',
    'On',
  ],
  mcp: [
    'Authorization URL',
    'Client ID',
    'Client Secret',
    'Discover + auto-register',
    'Display name',
    'Local Grafana port',
    'MCP URL',
    'Scopes',
    'Server ID',
    'Server Name',
    'Server URL',
    'Token URL',
    'Transport',
    'Trusted MCP server',
    'Type',
    'Use local Grafana endpoint',
  ],
  'service-graph': [
    'Auto-save sessions to knowledge graph',
    'Auto-scan interval',
    'Graphiti connection status',
    'Knowledge graph retention (days)',
    'Max graph edges',
    'Max graph nodes',
    'Session retention (days)',
  ],
  skills: [],
  workflows: [],
  prompts: [],
};

function openSection(tabId: SettingsTab) {
  const group = SETTINGS_GROUPS.find((candidate) => candidate.tabs.includes(tabId));
  if (group) {
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${group.label}`) }));
  }
  fireEvent.click(screen.getByTestId(testIds.appConfig.settingsTab(tabId)));
}

function collectControls(tabId: SettingsTab): string[] {
  const panel = screen.getByTestId(testIds.appConfig.settingsTabPanel(tabId));
  return [...panel.querySelectorAll<HTMLLabelElement>('label')]
    .map((element) => {
      const title = [...element.children].find((child) => !child.className.includes('Label-description'));
      return (title?.textContent ?? element.textContent ?? '').replace(/\s+/g, ' ').trim();
    })
    .filter((label) => label.length > 0)
    .sort();
}

beforeEach(() => {
  mockFetch.mockImplementation((options: FetchOptions) => {
    if (options.url?.endsWith('/settings')) {
      return of({ data: options.method === 'POST' ? {} : { jsonData: {} } });
    }
    return of({ data: { defaultSystemPrompt: 'mock system prompt' } });
  });
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value: () => ({ measureText: () => ({ width: 100 }) }),
  });
});

const props = {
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

describe('settings control inventory', () => {
  it.each(Object.keys(INVENTORY) as SettingsTab[])('renders the recorded controls in %s', async (tabId) => {
    render(<AppConfig {...props} />);
    openSection(tabId);

    if (tabId === 'mcp') {
      fireEvent.click(screen.getByTestId(testIds.appConfig.addMcpServerButton));
    }

    await waitFor(() => expect(screen.getByTestId(testIds.appConfig.settingsTabPanel(tabId))).toBeInTheDocument());
    const expected = INVENTORY[tabId].slice().sort();
    await waitFor(() => expect(collectControls(tabId)).toEqual(expected));
  });
});

describe('settings section registry', () => {
  it('lists the seven sections once each', () => {
    expect(SETTINGS_TABS).toHaveLength(7);
    expect(new Set(SETTINGS_TABS.map((tab) => tab.id)).size).toBe(7);
  });

  it('partitions every section into exactly one group', () => {
    const grouped = SETTINGS_GROUPS.flatMap((group) => group.tabs);
    expect(grouped.slice().sort()).toEqual(SETTINGS_TABS.map((tab) => tab.id).sort());
  });
});
