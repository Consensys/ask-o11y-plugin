import React from 'react';
import { useTheme2 } from '@grafana/ui';

export interface FollowUpChipsProps {
  suggestions: string[];
  onPick: (text: string) => void;
}

/**
 * Fill-only suggestions under an answer. A pick puts the text in the composer
 * and does not send it: the user still chooses to run it.
 */
export function FollowUpChips({ suggestions, onPick }: FollowUpChipsProps): React.ReactElement | null {
  const theme = useTheme2();

  const visible = suggestions.filter((suggestion) => suggestion.trim().length > 0).slice(0, 4);
  if (visible.length === 0) {
    return null;
  }

  return (
    <div className="mt-3 flex flex-wrap gap-2" aria-label="Follow-up suggestions">
      {visible.map((suggestion) => (
        <button
          key={suggestion}
          type="button"
          data-testid="follow-up-chip"
          onClick={() => onPick(suggestion)}
          className="rounded-full px-2.5 py-1 text-xs text-left transition-colors hover:brightness-95"
          style={{
            backgroundColor: theme.colors.background.secondary,
            border: `1px solid ${theme.colors.border.weak}`,
            color: theme.colors.text.secondary,
          }}
        >
          {suggestion}
        </button>
      ))}
    </div>
  );
}
