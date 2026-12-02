import React from 'react';
import { Select } from '@grafana/ui';
import type { ReasoningEffort } from '../../../../services/llmModels';

const OPTIONS: Array<{ label: string; value: ReasoningEffort; description: string }> = [
  { label: 'Default', value: 'default', description: 'Use the provider default' },
  { label: 'Low', value: 'low', description: 'Little or no extended thinking' },
  { label: 'Medium', value: 'medium', description: 'Balanced reasoning budget' },
  { label: 'High', value: 'high', description: 'Largest reasoning budget' },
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
    <div className="min-w-[120px]" data-testid="chat-reasoning-effort">
      <Select<ReasoningEffort>
        aria-label="Reasoning effort"
        options={OPTIONS.map(({ label, description, value: optionValue }) => ({
          label,
          value: optionValue,
          description,
        }))}
        value={value}
        disabled={disabled}
        width={14}
        onChange={(option) => {
          if (option.value) {
            onChange(option.value);
          }
        }}
      />
    </div>
  );
}
