import React from 'react';
import { Select } from '@grafana/ui';
import type { ReasoningEffort } from '../../../../services/llmModels';

const OPTIONS: Array<{ label: string; value: ReasoningEffort }> = [
  { label: 'Default', value: 'default' },
  { label: 'Low', value: 'low' },
  { label: 'Medium', value: 'medium' },
  { label: 'High', value: 'high' },
];

export interface ReasoningEffortSelectProps {
  value: ReasoningEffort;
  disabled?: boolean;
  onChange: (effort: ReasoningEffort) => void;
}

/**
 * The reasoning-effort control beside the model selector. Its value is sent as
 * `reasoning_effort`; grafana-llm-app forwards it to the provider, which maps it
 * to its own thinking budget. Providers without one ignore it.
 */
export function ReasoningEffortSelect({ value, disabled, onChange }: ReasoningEffortSelectProps): React.ReactElement {
  return (
    <div data-testid="chat-reasoning-effort">
      <Select<ReasoningEffort>
        aria-label="Reasoning effort"
        options={OPTIONS}
        value={value}
        disabled={disabled}
        width={13}
        onChange={(option) => {
          if (option.value) {
            onChange(option.value);
          }
        }}
      />
    </div>
  );
}
