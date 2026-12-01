import React, { ReactNode, useId } from 'react';
import { useTheme2 } from '@grafana/ui';

export interface SettingsCardProps {
  /** Omit for a section that holds a single card: the tab label is the title. */
  title?: string;
  /** One sentence, at most 140 characters. */
  description?: string;
  children: ReactNode;
  testId?: string;
}

/**
 * A titled group of settings controls. The card is the unit a reader scans:
 * related controls sit inside one card, and a card that repeats its tab label
 * is a bug, not a style.
 */
export function SettingsCard({ title, description, children, testId }: SettingsCardProps): React.ReactElement {
  const theme = useTheme2();
  const headingId = useId();

  return (
    <section
      aria-labelledby={title ? headingId : undefined}
      data-testid={testId}
      style={{
        backgroundColor: theme.colors.background.secondary,
        border: `1px solid ${theme.colors.border.weak}`,
        borderRadius: theme.shape.borderRadius(1),
        padding: theme.spacing(2),
        marginBottom: theme.spacing(2),
      }}
    >
      {title && (
        <h3 id={headingId} className="text-base font-medium mb-1">
          {title}
        </h3>
      )}
      {description && (
        <p className={`text-sm text-secondary ${title ? 'mb-3' : 'mb-2'}`}>{description}</p>
      )}
      {children}
    </section>
  );
}
