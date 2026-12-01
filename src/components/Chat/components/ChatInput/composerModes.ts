import type { LLMModelSelection } from '../../../../services/llmModels';

export type ChatMode = 'chat' | 'investigate' | 'dashboard' | 'learn';
export type ChatEffort = 'fast' | 'deep';

/** The skill each mode activates. Chat and Learn send none. */
export const MODE_SKILL: Record<ChatMode, string | undefined> = {
  chat: undefined,
  investigate: 'investigating-alerts',
  dashboard: 'building-dashboards',
  learn: undefined,
};

/** The existing model slot each effort maps to. */
export const EFFORT_MODEL: Record<ChatEffort, LLMModelSelection> = {
  fast: 'base',
  deep: 'large',
};

export interface RunOverrides {
  skill?: string;
  model: LLMModelSelection;
}

/**
 * What the composer contributes to the next run: the mode's skill and the
 * effort's model slot. A model pinned in the selector wins over the effort.
 */
export function buildRunOverrides({
  mode,
  effort,
  selectedModel,
}: {
  mode: ChatMode;
  effort: ChatEffort;
  selectedModel: LLMModelSelection;
}): RunOverrides {
  return {
    skill: MODE_SKILL[mode],
    model: selectedModel === 'auto' ? EFFORT_MODEL[effort] : selectedModel,
  };
}

export interface ComposerMessageInput {
  input: string;
  attachments: Array<{ label: string }>;
  contextPrefix?: string;
}

/**
 * Builds the message the run receives from the composer. Returns null when
 * there is nothing to send: a pending handoff prefix alone must not start a
 * run. Contexts are appended so a leading /skill command still parses.
 */
export function composeRunMessage({ input, attachments, contextPrefix }: ComposerMessageInput): string | null {
  if (!input.trim() && attachments.length === 0) {
    return null;
  }

  const hints = [
    attachments.length > 0 ? `Context: ${attachments.map((attachment) => attachment.label).join(', ')}` : '',
    contextPrefix ?? '',
  ]
    .filter(Boolean)
    .join(' · ');

  if (!hints) {
    return input;
  }
  return `${input}${input.trim() ? '\n\n' : ''}${hints}`;
}
