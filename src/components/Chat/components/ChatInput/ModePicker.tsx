import React from 'react';
import type { GrafanaTheme2 } from '@grafana/data';
import { useTheme2 } from '@grafana/ui';
import type { ChatMode } from './composerModes';

const MODES: Array<{ id: ChatMode; label: string; title: string }> = [
  { id: 'chat', label: 'Chat', title: 'Answer questions about your telemetry' },
  { id: 'investigate', label: 'Investigate', title: 'Investigate an alert or an incident' },
  { id: 'dashboard', label: 'Dashboard', title: 'Build or change a dashboard' },
  { id: 'learn', label: 'Learn', title: 'Explain how something works' },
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
