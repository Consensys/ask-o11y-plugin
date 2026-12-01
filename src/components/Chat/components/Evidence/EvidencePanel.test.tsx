import React from 'react';
import { render, screen } from '@testing-library/react';
import { EvidencePanel } from './EvidencePanel';
import type { ChatMessage } from '../../types';

jest.mock('../FinalReportCard/FinalReportCard', () => ({
  FinalReportCard: ({ report }: { report: { summary: string } }) => <div data-testid="mock-report">{report.summary}</div>,
}));

jest.mock('../GraphRenderer/GraphRenderer', () => ({
  GraphRenderer: ({ query }: { query: { query: string } }) => <div data-testid="mock-graph">{query.query}</div>,
}));

jest.mock('../LogsRenderer/LogsRenderer', () => ({
  LogsRenderer: () => <div data-testid="mock-logs" />,
}));

jest.mock('../TracesRenderer/TracesRenderer', () => ({
  TracesRenderer: () => <div data-testid="mock-traces" />,
}));

function assistant(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return { role: 'assistant', content: '', ...overrides };
}

describe('EvidencePanel', () => {
  it('lists every item and expands the final report by default', () => {
    render(
      <EvidencePanel
        messages={[
          assistant({ finalReport: { summary: 'first report' } }),
          assistant({ content: '```promql\nup\n```' }),
        ]}
      />
    );

    const list = screen.getByTestId('evidence-list');
    expect(list).toHaveTextContent('Final report');
    expect(list).toHaveTextContent('Panel');

    const body = screen.getByTestId('evidence-body');
    expect(body).toHaveAttribute('data-evidence-key', 'report:0:0');
    expect(screen.getByTestId('mock-report')).toHaveTextContent('first report');
    expect(screen.queryByTestId('mock-graph')).not.toBeInTheDocument();
  });

  it('keeps the same items and the same expanded key after a follow-up', () => {
    const initial = [
      assistant({ finalReport: { summary: 'first report' } }),
      assistant({ content: '```promql\nup\n```' }),
    ];

    const { rerender } = render(<EvidencePanel messages={initial} />);
    const expandedBefore = screen.getByTestId('evidence-body').getAttribute('data-evidence-key');

    rerender(<EvidencePanel messages={[...initial, assistant({ content: 'a follow-up answer' })]} />);

    const items = screen.getAllByTestId(/evidence-item-/);
    expect(items).toHaveLength(2);
    expect(screen.getByTestId('evidence-body')).toHaveAttribute('data-evidence-key', expandedBefore);
  });

  it('shows an empty state when the session has no evidence yet', () => {
    render(<EvidencePanel messages={[assistant({ content: 'plain answer' })]} />);

    expect(screen.getByText(/evidence appears here/i)).toBeInTheDocument();
  });
});

describe('EvidencePanel default selection', () => {
  it('expands the newest item when the session has no report', () => {
    render(<EvidencePanel messages={[assistant({ content: '```promql\nup\n```' })]} />);

    expect(screen.getByTestId('evidence-body')).toHaveAttribute('data-evidence-key', 'panel:0:0');
    expect(screen.getByTestId('mock-graph')).toHaveTextContent('up');
  });
});
