import React from 'react';
import type { GrafanaTheme2 } from '@grafana/data';
import { useTheme2 } from '@grafana/ui';
import type { ChatEffort, ChatMode } from './composerModes';

const MODES: Array<{ id: ChatMode; label: string; title: string }> = [
  { id: 'chat', label: 'Chat', title: 'Answer questions about your telemetry' },
  { id: 'investigate', label: 'Investigate', title: 'Investigate an alert or an incident' },
  { id: 'dashboard', label: 'Dashboard', title: 'Build or change a dashboard' },
  { id: 'learn', label: 'Learn', title: 'Explain how something works' },
];

const EFFORTS: Array<{ id: ChatEffort; label: string; title: string }> = [
  { id: 'fast', label: 'Fast', title: 'Use the base model slot' },
  { id: 'deep', label: 'Deep', title: 'Use the large model slot for a harder question' },
];

/**
 * The selected pill is filled with the primary colour, not just bold: the
 * highlight has to be readable at a glance in both themes.
 */
function pillStyle(theme: GrafanaTheme2, active: boolean): React.CSSProperties {
  return active
    ? {
        backgroundColor: theme.colors.primary.main,
        borderColor: theme.colors.primary.main,
        color: theme.colors.primary.contrastText,
        boxShadow: theme.shadows.z1,
        fontWeight: theme.typography.fontWeightMedium,
      }
    : {
        backgroundColor: 'transparent',
        borderColor: 'transparent',
        color: theme.colors.text.secondary,
      };
}

export interface ModePickerProps {
  mode: ChatMode;
  onModeChange: (mode: ChatMode) => void;
}

/** The mode pill that sits left of the send button. */
export function ModePicker({ mode, onModeChange }: ModePickerProps): React.ReactElement {
  const theme = useTheme2();

  return (
    <div
      role="radiogroup"
      aria-label="Chat mode"
      className="flex items-center gap-0.5 rounded-full px-1 py-0.5"
      style={{ backgroundColor: theme.colors.background.secondary, border: `1px solid ${theme.colors.border.weak}` }}
    >
      {MODES.map((option) => (
        <button
          key={option.id}
          type="button"
          role="radio"
          aria-checked={mode === option.id}
          title={option.title}
          onClick={() => onModeChange(option.id)}
          className="px-2 py-0.5 text-xs rounded-full border transition-colors hover:brightness-110"
          style={pillStyle(theme, mode === option.id)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export interface EffortPickerProps {
  effort: ChatEffort;
  onEffortChange: (effort: ChatEffort) => void;
}

/** The effort segmented control beside the model selector. */
export function EffortPicker({ effort, onEffortChange }: EffortPickerProps): React.ReactElement {
  const theme = useTheme2();

  return (
    <div
      role="radiogroup"
      aria-label="Reasoning effort"
      className="flex items-center gap-0.5 rounded-full px-1 py-0.5"
      style={{ backgroundColor: theme.colors.background.secondary, border: `1px solid ${theme.colors.border.weak}` }}
    >
      {EFFORTS.map((option) => (
        <button
          key={option.id}
          type="button"
          role="radio"
          aria-checked={effort === option.id}
          title={option.title}
          onClick={() => onEffortChange(option.id)}
          className="px-2 py-0.5 text-xs rounded-full border transition-colors hover:brightness-110"
          style={pillStyle(theme, effort === option.id)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
