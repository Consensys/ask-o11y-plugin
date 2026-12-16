import type { LLMRequestField, MCPServerConfig } from '../../../types/plugin';

/**
 * The editable settings form state. Moved here unchanged from `AppConfig`, so
 * every section and the shell share one type for `onChange`.
 */
export type SettingsFormState = {
  maxTotalTokens: number;
  mcpServers: MCPServerConfig[];
  useBuiltInMCP: boolean;
  builtInMCPAvailable: boolean | null;
  builtInMCPToolSelections: Record<string, boolean>;
  useLocalGrafanaURL: boolean;
  localGrafanaPort: number;
  expandedAdvanced: Set<string>;
  kioskModeEnabled: boolean;
  chatPanelPosition: 'left' | 'right';
  defaultSystemPrompt: string;
  graphitiScanInterval: string;
  graphitiConnected: boolean | null;
  graphitiDiscovering: boolean;
  graphitiRunId: string | null;
  graphitiToolCount: number;
  graphitiError: string | null;
  serviceGraphMaxNodes: number;
  serviceGraphMaxEdges: number;
  graphitiAutoSaveSessionsEnabled: boolean;
  sessionTTLDays: number;
  graphitiEpisodeTTLDays: number;
  approvalPolicy: string;
  maxParallelToolCalls: number;
  agentEvalCaptureEnabled: boolean;
  toolSearchMode: string;
  toolSearchBudgetTokens: number;
  toolSearchAlwaysInclude: string;
  llmRequestFields: LLMRequestField[];
  /** A newly typed salt; empty keeps the stored one. */
  llmRequestFieldsSalt: string;
  /** True after the admin clicked Reset on a stored salt. */
  llmRequestFieldsSaltReset: boolean;
};

/**
 * Save state for one settings section. The shell owns the state; a section
 * renders a `SectionSaveBar` from it.
 */
export interface SectionSaveState {
  /** True when the section's values differ from the saved settings. */
  dirty: boolean;
  status: 'idle' | 'saving' | 'saved' | 'error';
  /** Shown when status is 'error'. */
  error?: string;
  /** True when the section cannot be saved for a validation reason. */
  disabled?: boolean;
  onSave: () => void;
}
