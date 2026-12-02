import React, { useState } from 'react';
import { Icon, useTheme2 } from '@grafana/ui';
import type { RenderedToolCall } from '../../types';
import { ToolCallsSection } from '../ToolCallsSection/ToolCallsSection';

/** A readable step label for a tool call: a verb and its target. */
export function describeToolCall(call: RenderedToolCall): string {
  const name = call.name.toLowerCase();
  if (name.includes('prometheus') || name.includes('promql')) {
    return 'Queried Prometheus';
  }
  if (name.includes('loki') || name.includes('logql')) {
    return 'Searched Loki';
  }
  if (name.includes('tempo') || name.includes('traceql')) {
    return 'Searched Tempo';
  }
  if (name.includes('dashboard')) {
    return 'Checked dashboards';
  }
  if (name.includes('datasource')) {
    return 'Listed data sources';
  }
  return `Ran ${call.name}`;
}

export interface StepChipsProps {
  calls: RenderedToolCall[];
}

/**
 * The work the agent did, one chip per tool call. The raw tool log stays one
 * click away so the answer reads as work, not as a collapsed transcript.
 */
export function StepChips({ calls }: StepChipsProps): React.ReactElement | null {
  const theme = useTheme2();
  const [showRaw, setShowRaw] = useState(false);

  if (calls.length === 0) {
    return null;
  }

  return (
    <div className="mb-4">
      <div className="flex flex-wrap items-center gap-1.5" aria-label="Agent steps">
        {calls.map((call, index) => (
          <span
            key={`${call.name}-${index}`}
            data-testid={`step-chip-${index}`}
            title={call.error ? `${describeToolCall(call)}: ${call.error}` : describeToolCall(call)}
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs"
            style={{
              backgroundColor: theme.colors.background.secondary,
              border: `1px solid ${call.error ? theme.colors.error.border : theme.colors.border.weak}`,
              color: call.error ? theme.colors.error.text : theme.colors.text.secondary,
              opacity: call.running ? 0.7 : 1,
            }}
          >
            <Icon name={call.error ? 'exclamation-triangle' : call.running ? 'spinner' : 'check'} size="xs" />
            {call.running ? `Running ${call.name}` : describeToolCall(call)}
          </span>
        ))}
        <button
          type="button"
          data-testid="step-chip-show-raw"
          aria-expanded={showRaw}
          onClick={() => setShowRaw((open) => !open)}
          className="text-xs text-secondary hover:text-primary underline-offset-2 hover:underline"
        >
          {showRaw ? 'Hide raw' : 'Show raw'}
        </button>
      </div>
      {showRaw && (
        <div className="mt-2">
          <ToolCallsSection toolCalls={calls} />
        </div>
      )}
    </div>
  );
}
