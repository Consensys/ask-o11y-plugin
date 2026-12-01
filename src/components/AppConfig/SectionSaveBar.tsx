import React from 'react';
import { Alert, Button, Icon } from '@grafana/ui';
import type { SectionSaveState } from './sections/types';

export interface SectionSaveBarProps extends SectionSaveState {
  /** Optional test id, for a section whose save control a test targets. */
  testId?: string;
}

/**
 * The save control for one settings-form section, with its confirmation and its
 * error. Action-driven sections (Skills, Workflows, System prompt) keep their
 * own save controls and do not render this.
 */
export function SectionSaveBar({ dirty, status, error, disabled, onSave, testId }: SectionSaveBarProps): React.ReactElement {
  const saving = status === 'saving';

  return (
    <div className="flex flex-col gap-2">
      {status === 'error' && error && (
        <Alert severity="error" title="Settings not saved">
          {error}
        </Alert>
      )}
      <div className="flex items-center justify-end gap-3">
        {status === 'saved' && (
          <span className="flex items-center gap-1 text-sm text-secondary">
            <Icon name="check" />
            Saved
          </span>
        )}
        <Button onClick={onSave} disabled={!dirty || saving || disabled} variant="primary" data-testid={testId}>
          Save changes
        </Button>
      </div>
    </div>
  );
}
