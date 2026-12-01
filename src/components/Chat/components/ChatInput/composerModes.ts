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
