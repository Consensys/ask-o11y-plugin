import React from 'react';
import { Field, Input, RadioButtonGroup, Switch } from '@grafana/ui';
import { SettingsCard } from '../SettingsCard';
import { SectionSaveBar } from '../SectionSaveBar';
import { testIds } from '../../testIds';
import {
  DEFAULT_MAX_TOTAL_TOKENS,
  DEFAULT_TOOL_SEARCH_BUDGET_TOKENS,
  MAX_TOTAL_TOKENS,
  MIN_TOTAL_TOKENS,
  TOOL_SEARCH_BUDGET_TOKENS_LIMIT,
  TOOL_SEARCH_MODES,
} from './constants';
import type { SectionSaveState, SettingsFormState } from './types';

export interface RuntimeSectionProps {
  approvalPolicy: string;
  maxParallelToolCalls: number;
  agentEvalCaptureEnabled: boolean;
  maxTotalTokens: number;
  maxTotalTokensError?: string;
  toolSearchMode: string;
  toolSearchBudgetTokens: number;
  toolSearchAlwaysInclude: string;
  toolSearchInvalid: boolean;
  validationDisabled: boolean;
  onChange: (patch: Partial<SettingsFormState>) => void;
  save: SectionSaveState;
  /** Extra cards saved by this section's save bar, rendered before Tool discovery. */
  children?: React.ReactNode;
}

/**
 * The Runtime section: how the agent runs, how much context it may use, and how
 * tools are discovered. Two cards, so each carries its own title.
 */
export function RuntimeSection({
  approvalPolicy,
  maxParallelToolCalls,
  agentEvalCaptureEnabled,
  maxTotalTokens,
  maxTotalTokensError,
  toolSearchMode,
  toolSearchBudgetTokens,
  toolSearchAlwaysInclude,
  toolSearchInvalid,
  validationDisabled,
  onChange,
  save,
  children,
}: RuntimeSectionProps): React.ReactElement {
  const toolSearchBudgetInvalid =
    toolSearchBudgetTokens < 1 || toolSearchBudgetTokens > TOOL_SEARCH_BUDGET_TOKENS_LIMIT;

  return (
    <>
      <SettingsCard
        title="Approval and execution"
        description="How the agent decides to act, how many tool calls it runs at once, and how much context it may use."
      >
        <Field
          label="Approval policy"
          description="Controls whether risky tool calls pause until the user approves them. When off, risky tool calls run without an approval prompt."
        >
          <RadioButtonGroup
            value={approvalPolicy}
            onChange={(value) => onChange({ approvalPolicy: value })}
            options={[
              { label: 'Gate writes and external actions', value: 'approval-gated-writes' },
              { label: 'Off', value: 'off' },
            ]}
          />
        </Field>

        <Field
          label="Max parallel tool calls"
          description="Bounds the tool calls that run concurrently when the model emits several calls in one turn (default: 4)."
          className="mt-2"
          invalid={validationDisabled}
          error={validationDisabled ? 'Enter a value from 1 to 16' : undefined}
        >
          <Input
            width={20}
            name="maxParallelToolCalls"
            type="number"
            min={1}
            max={16}
            value={maxParallelToolCalls}
            onChange={(event) => onChange({ maxParallelToolCalls: parseInt(event.currentTarget.value, 10) || 0 })}
            invalid={validationDisabled}
          />
        </Field>

        <Field
          label="Capture eval traces"
          description="Stores experimental eval inputs and scores when eval routes are enabled."
          className="mt-2"
        >
          <Switch
            value={agentEvalCaptureEnabled}
            onChange={(event) => onChange({ agentEvalCaptureEnabled: event.currentTarget.checked })}
          />
        </Field>

        <Field
          label="Max Total Tokens"
          description={`Maximum prompt-plus-completion budget per LLM call (minimum: ${MIN_TOTAL_TOKENS}, maximum: ${MAX_TOTAL_TOKENS}, default: ${DEFAULT_MAX_TOTAL_TOKENS}). Set this to your model's context window; a larger value causes context-length errors.`}
          className="mt-2"
          invalid={!!maxTotalTokensError}
          error={maxTotalTokensError}
        >
          <Input
            width={60}
            name="maxTotalTokens"
            id="config-max-tokens"
            data-testid={testIds.appConfig.maxTotalTokens}
            type="number"
            value={maxTotalTokens}
            placeholder={String(DEFAULT_MAX_TOTAL_TOKENS)}
            min={MIN_TOTAL_TOKENS}
            max={MAX_TOTAL_TOKENS}
            onChange={(event) => onChange({ maxTotalTokens: parseInt(event.currentTarget.value, 10) || 0 })}
            invalid={!!maxTotalTokensError}
          />
        </Field>
      </SettingsCard>

      {children}

      <SettingsCard
        title="Tool discovery"
        description="Send every tool definition with every request, or discover tools on demand."
      >
        <Field
          label="Mode"
          description="Without discovery every MCP tool definition is sent with every request, which costs tokens per tool. Discovery sends one small search_tools tool and activates only the tools the model asks for."
        >
          <div data-testid={testIds.appConfig.toolSearchMode}>
            <RadioButtonGroup
              options={TOOL_SEARCH_MODES.map(({ label, value }) => ({ label, value }))}
              value={toolSearchMode}
              onChange={(value) => onChange({ toolSearchMode: value })}
            />
          </div>
        </Field>

        {toolSearchMode === 'auto' && (
          <Field
            label="Discovery threshold (tokens)"
            description={`Discovery turns on only when the tool definitions exceed this many tokens (default: ${DEFAULT_TOOL_SEARCH_BUDGET_TOKENS})`}
            className="mt-2"
            invalid={toolSearchBudgetInvalid}
            error={toolSearchBudgetInvalid ? `Enter a value from 1 to ${TOOL_SEARCH_BUDGET_TOKENS_LIMIT}` : undefined}
          >
            <Input
              width={20}
              name="toolSearchBudgetTokens"
              type="number"
              min={1}
              max={TOOL_SEARCH_BUDGET_TOKENS_LIMIT}
              value={toolSearchBudgetTokens}
              onChange={(event) => onChange({ toolSearchBudgetTokens: parseInt(event.currentTarget.value, 10) || 0 })}
              data-testid={testIds.appConfig.toolSearchBudget}
              invalid={toolSearchBudgetInvalid}
            />
          </Field>
        )}

        <Field
          label="Always include tools"
          description="Comma-separated tool names, or prefixes ending in *, that are sent even when discovery is on. Leave empty to discover every tool."
          className="mt-2"
        >
          <Input
            width={60}
            name="toolSearchAlwaysInclude"
            value={toolSearchAlwaysInclude}
            onChange={(event) => onChange({ toolSearchAlwaysInclude: event.currentTarget.value })}
            placeholder="alerting_rules_read, mcp-grafana_*"
            data-testid={testIds.appConfig.toolSearchAlwaysInclude}
          />
        </Field>

        <div className="mt-4">
          <SectionSaveBar {...save} disabled={save.disabled || toolSearchInvalid} />
        </div>
      </SettingsCard>
    </>
  );
}
