import type { ComponentProps } from 'react';
import type { Tab } from '@grafana/ui';

/**
 * The settings surface is split into seven tabs. Tab ids are persisted in the
 * URL hash and in sessionStorage, so they must never change.
 */
export type SettingsTab = 'general' | 'agent-runtime' | 'mcp' | 'service-graph' | 'skills' | 'workflows' | 'prompts';

export interface SettingsTabDefinition {
  id: SettingsTab;
  label: string;
  icon: ComponentProps<typeof Tab>['icon'];
}

export const SETTINGS_TABS: SettingsTabDefinition[] = [
  { id: 'general', label: 'General', icon: 'sliders-v-alt' },
  { id: 'agent-runtime', label: 'Agent Runtime', icon: 'ai' },
  { id: 'mcp', label: 'MCP', icon: 'plug' },
  { id: 'service-graph', label: 'Service Graph', icon: 'sitemap' },
  { id: 'skills', label: 'Skills', icon: 'layer-group' },
  { id: 'workflows', label: 'Workflows', icon: 'rocket' },
  { id: 'prompts', label: 'Prompts', icon: 'comment-alt-message' },
];

export type SettingsGroupId = 'assistant' | 'agent' | 'tools' | 'knowledge';

export interface SettingsGroup {
  id: SettingsGroupId;
  label: string;
  tabs: SettingsTab[];
}

/**
 * The four groups are a partition of SETTINGS_TABS: every tab belongs to
 * exactly one group, and the first tab of a group is the one a click opens.
 */
export const SETTINGS_GROUPS: SettingsGroup[] = [
  { id: 'assistant', label: 'Assistant', tabs: ['general', 'prompts'] },
  { id: 'agent', label: 'Agent', tabs: ['agent-runtime', 'workflows'] },
  { id: 'tools', label: 'Tools', tabs: ['mcp', 'skills'] },
  { id: 'knowledge', label: 'Knowledge', tabs: ['service-graph'] },
];

export function isSettingsTab(value: string | null): value is SettingsTab {
  return SETTINGS_TABS.some((tab) => tab.id === value);
}
