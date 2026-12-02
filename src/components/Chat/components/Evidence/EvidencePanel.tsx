import React, { useMemo, useState } from 'react';
import { useTheme2 } from '@grafana/ui';
import type { ChatMessage, ContentSection } from '../../types';
import { deriveEvidence, EvidenceItem } from './deriveEvidence';
import { FinalReportCard } from '../FinalReportCard/FinalReportCard';
import { ChatMarkdown } from '../ChatMessage/ChatMarkdown';
import { GraphRenderer } from '../GraphRenderer/GraphRenderer';
import { LogsRenderer } from '../LogsRenderer/LogsRenderer';
import { TracesRenderer } from '../TracesRenderer/TracesRenderer';

export interface EvidencePanelProps {
  messages: ChatMessage[];
}

function buildTimeRange(query: ContentSection['query']): { from: string; to: string } | undefined {
  if (!query?.from) {
    return undefined;
  }
  return { from: query.from, to: query.to || 'now' };
}

function itemLabel(item: EvidenceItem): string {
  if (item.kind === 'report') {
    return 'Final report';
  }
  if (item.kind === 'citations') {
    return `Citations (${item.evidence.length})`;
  }
  return `Panel · ${item.section.type}`;
}

function EvidenceBody({ item }: { item: EvidenceItem }): React.ReactElement {
  const theme = useTheme2();

  if (item.kind === 'report') {
    // The card only renders for RCA reports (hypotheses or validation). A plain
    // chat report still needs its verdict and summary on the canvas.
    const hasCard = Boolean(item.report.hypotheses?.length || item.report.validation);
    if (hasCard) {
      return <FinalReportCard report={item.report} />;
    }
    return (
      <div className="space-y-2 text-sm text-primary">
        {item.report.verdict && <div className="font-medium">{item.report.verdict}</div>}
        {item.report.summary && <ChatMarkdown content={item.report.summary} />}
        {item.report.nextSteps && item.report.nextSteps.length > 0 && (
          <div>
            <div className="font-medium">Next steps</div>
            <ul className="list-disc pl-5 text-secondary">
              {item.report.nextSteps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    );
  }

  if (item.kind === 'panel') {
    const timeRange = buildTimeRange(item.section.query);
    if (item.section.type === 'promql') {
      return (
        <GraphRenderer
          query={item.section.query!}
          defaultTimeRange={timeRange}
          visualizationType={item.section.query?.visualization}
        />
      );
    }
    if (item.section.type === 'logql') {
      return <LogsRenderer query={item.section.query!} defaultTimeRange={timeRange} />;
    }
    return <TracesRenderer query={item.section.query!} defaultTimeRange={timeRange} />;
  }

  return (
    <div className="space-y-2">
      {item.evidence.map((citation) => (
        <div
          key={citation.id}
          className="rounded px-3 py-2 text-xs leading-relaxed"
          style={{
            backgroundColor: theme.colors.background.secondary,
            border: `1px solid ${theme.colors.border.weak}`,
          }}
        >
          <div className="font-medium text-primary">{citation.title}</div>
          <div className="mt-1 break-words text-secondary">{citation.summary}</div>
        </div>
      ))}
    </div>
  );
}

/**
 * The evidence canvas: a list of derived artefacts with the newest expanded.
 * The expanded item stays selected across a follow-up because the selection is
 * keyed by the item's stable message key.
 */
export function EvidencePanel({ messages }: EvidencePanelProps): React.ReactElement {
  const theme = useTheme2();
  const items = useMemo(() => deriveEvidence(messages), [messages]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  // The final report is the headline of the canvas; without one, the newest
  // item wins. A citation list is never the first thing a user sees.
  const latestReport = items.filter((item) => item.kind === 'report').slice(-1)[0];
  const defaultKey = latestReport?.key ?? (items.length > 0 ? items[items.length - 1].key : null);
  const activeKey =
    selectedKey && items.some((item) => item.key === selectedKey) ? selectedKey : defaultKey;
  const activeItem = items.find((item) => item.key === activeKey);

  if (items.length === 0) {
    return (
      <div className="p-4 text-xs text-secondary" style={{ backgroundColor: theme.colors.background.primary }}>
        Evidence appears here as the conversation collects reports, panels and citations.
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      <div
        data-testid="evidence-list"
        className="flex flex-wrap gap-1 border-b border-weak p-1.5 flex-shrink-0"
      >
        {items.map((item) => (
          <button
            key={item.key}
            data-testid={`evidence-item-${item.key}`}
            aria-pressed={item.key === activeKey}
            onClick={() => setSelectedKey(item.key)}
            className={`px-2 py-0.5 text-xs rounded transition-colors ${
              item.key === activeKey ? 'bg-secondary text-primary font-medium' : 'text-secondary hover:text-primary'
            }`}
          >
            {itemLabel(item)}
          </button>
        ))}
      </div>
      <div
        className="flex-1 min-h-0 overflow-auto p-2"
        data-testid="evidence-body"
        data-evidence-key={activeKey ?? undefined}
      >
        {activeItem && <EvidenceBody item={activeItem} />}
      </div>
    </div>
  );
}
