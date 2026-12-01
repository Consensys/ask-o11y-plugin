import type { ComponentProps } from 'react';
import type { Tab } from '@grafana/ui';

/**
 * The settings surface is one row of seven sections. Labels name the object a
 * section controls; ids are internal and appear in the URL hash and in
 * sessionStorage.
 *
 * The order reads as: how it looks, how it speaks, how it runs, what it can do,
 * what it automates, what it remembers.
 */
export type SettingsTab =
  | 'display'
  | 'prompts'
  | 'agent-runtime'
  | 'skills'
  | 'mcp'
  | 'workflows'
  | 'service-graph';

export interface SettingsTabDefinition {
  id: SettingsTab;
  label: string;
  icon: ComponentProps<typeof Tab>['icon'];
}

export const SETTINGS_TABS: SettingsTabDefinition[] = [
  { id: 'display', label: 'Display', icon: 'sliders-v-alt' },
  { id: 'prompts', label: 'System prompt', icon: 'comment-alt-message' },
  { id: 'agent-runtime', label: 'Runtime', icon: 'ai' },
  { id: 'skills', label: 'Skills', icon: 'layer-group' },
  { id: 'mcp', label: 'MCP servers', icon: 'plug' },
  { id: 'workflows', label: 'Workflows', icon: 'rocket' },
  { id: 'service-graph', label: 'Service graph', icon: 'sitemap' },
];

export function isSettingsTab(value: string | null): value is SettingsTab {
  return SETTINGS_TABS.some((tab) => tab.id === value);
}

/**
 * Tab ids that existed before this feature. The hash and the stored tab can
 * still carry them, so they resolve to their current section instead of
 * dropping the user back to the first tab.
 */
export const LEGACY_TAB_IDS: Record<string, SettingsTab> = {
  general: 'display',
};

export function resolveSettingsTab(value: string | null): SettingsTab | null {
  if (isSettingsTab(value)) {
    return value;
  }
  if (value && LEGACY_TAB_IDS[value]) {
    return LEGACY_TAB_IDS[value];
  }
  return null;
}
