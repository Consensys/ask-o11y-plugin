import React from 'react';
import { Alert, Spinner } from '@grafana/ui';
import { PromptEditor } from '../PromptEditor';
import { testIds } from '../../testIds';

export interface SystemPromptSectionProps {
  promptDefaults: { defaultSystemPrompt: string } | null;
  currentValue: string;
  error?: string;
  onSave: (value: string) => void;
}

/**
 * The System prompt section. The editor keeps its own save control, so this
 * section has no shell save bar and no card heading: the tab names it.
 */
export function SystemPromptSection({
  promptDefaults,
  currentValue,
  error,
  onSave,
}: SystemPromptSectionProps): React.ReactElement {
  if (!promptDefaults) {
    return (
      <div className="flex items-center gap-2 text-secondary text-sm">
        <Spinner />
        <span>Loading prompt templates...</span>
      </div>
    );
  }

  return (
    <div>
      <p className="text-sm text-secondary mb-3">
        Customize the base system prompt used across all conversations. Templates use Go text/template syntax. Domain
        workflows live in skills — edit them in the Skills tab.
      </p>

      {error && (
        <Alert severity="error" title="System prompt not saved" className="mb-3">
          {error}
        </Alert>
      )}

      <PromptEditor
        label="System Prompt"
        description="Base instructions for the AI assistant across all conversation types."
        currentValue={currentValue}
        defaultValue={promptDefaults.defaultSystemPrompt}
        onSave={onSave}
        testIdPrefix={testIds.appConfig.promptEditor.system}
      />
    </div>
  );
}
