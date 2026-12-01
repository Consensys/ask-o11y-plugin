import type { Query } from './utils/promqlParser';
import type { SkillCommand } from '../../services/skillsClient';
import type { ChatEffort, ChatMode } from './components/ChatInput/composerModes';
import type { ContextAttachment } from './components/ChatInput/contextSources';

/** Content item from MCP tool response */
export interface ToolResponseContent {
  type: 'text' | 'image' | 'resource';
  text?: string;
  data?: string;
  mimeType?: string;
}

/** Response from an MCP tool call */
export interface ToolCallResponse {
  content: ToolResponseContent[];
  isError?: boolean;
}

/** Rendered tool call with status and response */
export interface RenderedToolCall {
  name: string;
  arguments: string;
  running: boolean;
  error?: string;
  response?: ToolCallResponse;
}

export interface AgentEvidenceItem {
  id: string;
  title: string;
  summary: string;
  source?: string;
  toolName?: string;
  query?: string;
  datasourceUid?: string;
  timeRange?: string;
}

export interface AgentApprovalItem {
  approvalId: string;
  runId?: string;
  toolCallId: string;
  toolName: string;
  risk: string;
  reason: string;
  arguments: string;
  decision?: string;
  comment?: string;
  resolvedAt?: string;
  resolving?: boolean;
  error?: string;
}

export interface AgentFinalReport {
  verdict?: string;
  confidence?: string;
  summary: string;
  evidenceIds?: string[];
  gaps?: string[];
  nextSteps?: string[];
  /** Ranked RCA hypotheses parsed from the rca-report block (alert investigations only). */
  hypotheses?: AgentFinalReportHypothesis[];
  /** Outcome of the backend's report validators; absent for plain chat runs. */
  validation?: AgentFinalReportValidation;
}

export interface AgentFinalReportHypothesis {
  rank?: number;
  component?: string;
  faultType?: string;
  confidence?: string;
  evidenceIds?: string[];
  propagationPath?: string[];
  firstSeen?: string;
}

export interface AgentFinalReportValidation {
  evidenceGrounded: boolean;
  temporalOk: boolean;
  topologyConsistent: boolean;
  warnings?: string[];
  repaired?: boolean;
}

/** Reference to a Grafana page (dashboard or explore) */
export interface GrafanaPageRef {
  type: 'dashboard' | 'explore';
  url: string;
  uid?: string;
  title?: string;
}

/** A skill active for the assistant turn, rendered as a chip. */
export interface AgentSkillBadge {
  name: string;
  description?: string;
}

/** Chat message from user or assistant */
export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  /** Skill activated for this turn (slash command, deep link, or retry); stored so retry reuses it. */
  skill?: string;
  toolCalls?: RenderedToolCall[];
  evidence?: AgentEvidenceItem[];
  approvals?: AgentApprovalItem[];
  finalReport?: AgentFinalReport;
  pageRefs?: GrafanaPageRef[];
  skills?: AgentSkillBadge[];
  /** Tools activated by a bounded tool search during this turn. */
  discoveredTools?: AgentSkillBadge[];
  timestamp?: Date;
  /** Set when the agent run for this assistant turn failed; surfaced as a retryable error in the UI. */
  error?: string;
}

/** Content section returned by splitContentByPromQL */
export interface ContentSection {
  type: 'text' | 'promql' | 'logql' | 'traceql';
  content: string;
  query?: Query;
}

/** Props for the chat interface state */
export interface ChatInterfaceProps {
  chatHistory: ChatMessage[];
  currentInput: string;
  isGenerating: boolean;
  currentSessionTitle?: string;
  currentModelLabel?: string;
  setCurrentInput: (value: string) => void;
  sendMessage: () => void;
  handleKeyPress: (e: React.KeyboardEvent) => void;
  chatContainerRef: React.RefObject<HTMLDivElement> | React.RefCallback<HTMLDivElement>;
  chatInputRef: React.RefObject<{ focus: () => void; clear: () => void }>;
  bottomSpacerRef: React.RefObject<HTMLDivElement>;
  leftSlot?: React.ReactNode;
  rightSlot?: React.ReactNode;
  readOnly?: boolean;
  onSuggestionClick?: (message: string, skill?: string) => void;
  /** Fill the composer with a follow-up suggestion; does not send it. */
  onFollowUpPick?: (text: string) => void;
  /** Composer mode and its skill. */
  mode?: ChatMode;
  onModeChange?: (mode: ChatMode) => void;
  /** Composer effort and its model slot. */
  effort?: ChatEffort;
  onEffortChange?: (effort: ChatEffort) => void;
  /** Context attached with `@`, rendered as chips. */
  attachments?: ContextAttachment[];
  onAttachmentsChange?: (attachments: ContextAttachment[]) => void;
  /** Pickable skills offered as /name slash commands in the chat input. */
  skillCommands?: SkillCommand[];
  queuedMessageCount: number;
  onStopGeneration?: () => void;
  onResolveApproval?: (
    approval: AgentApprovalItem,
    decision: 'approved' | 'rejected',
    approvalScope?: 'once' | 'always'
  ) => Promise<void>;
  /** Re-send the most recent user prompt after a failed run. */
  onRetry?: () => void;
}

/** Props for the Grafana page panel */
export interface GrafanaPageProps {
  pageRefs: Array<GrafanaPageRef & { messageIndex: number }>;
  kioskModeEnabled?: boolean;
  isVisible?: boolean;
  onRemoveTab?: (index: number) => void;
  onClose?: () => void;
}
