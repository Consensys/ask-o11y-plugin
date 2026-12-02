/**
 * Unit tests for ChatMessage component
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { ChatMessage } from './ChatMessage';
import { ChatMessage as ChatMessageType } from '../../types';

// Mock Grafana UI
const mockTheme = {
  isDark: false,
  colors: {
    text: {
      primary: '#000',
      secondary: '#666',
      disabled: '#999',
      link: '#1f62c4',
      linkHover: '#123f80',
      maxContrast: '#000',
    },
    background: { primary: '#fff', secondary: '#f5f5f5', canvas: '#fafafa' },
    border: { weak: '#ddd', medium: '#bbb' },
    primary: { main: '#7c3aed', contrastText: '#fff' },
    action: { hover: 'rgba(0, 0, 0, 0.05)' },
  },
  spacing: (factor: number) => `${factor * 8}px`,
  shape: { radius: { pill: '999px', default: '2px' } },
  typography: {
    body: { fontSize: '14px', fontWeight: 400, lineHeight: 1.6, fontFamily: 'sans' },
    code: { fontSize: '14px', fontWeight: 400, lineHeight: 1.6, fontFamily: 'mono' },
    fontFamilyMonospace: 'monospace',
    fontWeightBold: 600,
  },
};

jest.mock('@grafana/ui', () => ({
  useTheme2: () => mockTheme,
  useStyles2: (getStyles: (theme: any) => any) => getStyles(mockTheme),
  Button: ({ children, disabled, onClick, 'data-testid': dataTestId }: any) => (
    <button disabled={disabled} onClick={onClick} data-testid={dataTestId}>
      {children}
    </button>
  ),
  Icon: ({ name }: any) => <span data-testid={`icon-${name}`} />,
  Alert: ({ children, title }: any) => (
    <div role="alert" aria-label={title}>
      {children}
    </div>
  ),
}));

// Mock child components to simplify testing
jest.mock('../ToolCallsSection/ToolCallsSection', () => ({
  ToolCallsSection: ({ toolCalls }: any) => (
    <div data-testid="tool-calls-section">Tool Calls: {toolCalls?.length || 0}</div>
  ),
}));

jest.mock('../FinalReportCard/FinalReportCard', () => ({
  FinalReportCard: ({ report }: any) => <div data-testid="final-report">{report.summary}</div>,
}));

jest.mock('../GraphRenderer/GraphRenderer', () => ({
  GraphRenderer: () => <div data-testid="graph-renderer">Graph</div>,
}));

jest.mock('../LogsRenderer/LogsRenderer', () => ({
  LogsRenderer: () => <div data-testid="logs-renderer">Logs</div>,
}));

jest.mock('../TracesRenderer/TracesRenderer', () => ({
  TracesRenderer: () => <div data-testid="traces-renderer">Traces</div>,
}));

jest.mock('marked', () => ({
  marked: {
    parse: (content: string) => `<p data-testid="markdown-content">${content}</p>`,
    use: jest.fn(),
  },
}));

jest.mock('dompurify', () => ({
  __esModule: true,
  default: {
    sanitize: (html: string) => html,
    addHook: jest.fn(),
    removeHook: jest.fn(),
  },
}));

// Mock the PromQL parser
jest.mock('../../utils/promqlParser', () => ({
  splitContentByPromQL: (content: string) => [{ type: 'text', content }],
}));

describe('ChatMessage', () => {
  describe('user messages', () => {
    it('should render user message content', () => {
      const message: ChatMessageType = {
        role: 'user',
        content: 'Hello, how are you?',
      };

      render(<ChatMessage message={message} />);

      expect(screen.getByText('Hello, how are you?')).toBeInTheDocument();
    });

    it('should have user message aria label', () => {
      const message: ChatMessageType = {
        role: 'user',
        content: 'Test message',
      };

      render(<ChatMessage message={message} />);

      expect(screen.getByRole('article', { name: 'User message' })).toBeInTheDocument();
    });

    it('should be right-aligned', () => {
      const message: ChatMessageType = {
        role: 'user',
        content: 'Test',
      };

      const { container } = render(<ChatMessage message={message} />);

      const wrapper = container.querySelector('.justify-end');
      expect(wrapper).toBeInTheDocument();
    });

    it('should have appropriate styling classes', () => {
      const message: ChatMessageType = {
        role: 'user',
        content: 'Test',
      };

      const { container } = render(<ChatMessage message={message} />);

      expect(container.querySelector('.rounded-xl')).toBeInTheDocument();
    });
  });

  describe('assistant messages', () => {
    it('should render assistant message content', () => {
      const message: ChatMessageType = {
        role: 'assistant',
        content: 'I am fine, thank you!',
      };

      render(<ChatMessage message={message} />);

      expect(screen.getByTestId('markdown-content')).toBeInTheDocument();
    });

    it('should have assistant message aria label', () => {
      const message: ChatMessageType = {
        role: 'assistant',
        content: 'Test response',
      };

      render(<ChatMessage message={message} />);

      expect(screen.getByRole('article', { name: 'Assistant message' })).toBeInTheDocument();
    });

    it('should render tool steps with the raw calls behind a disclosure', () => {
      const message: ChatMessageType = {
        role: 'assistant',
        content: 'Here are the results',
        toolCalls: [
          {
            name: 'prometheus_query',
            arguments: '{}',
            running: false,
          },
        ],
      };

      render(<ChatMessage message={message} />);

      expect(screen.getByText('Queried Prometheus')).toBeInTheDocument();
      expect(screen.queryByTestId('tool-calls-section')).not.toBeInTheDocument();

      fireEvent.click(screen.getByText('Show raw'));

      expect(screen.getByTestId('tool-calls-section')).toBeInTheDocument();
      expect(screen.getByText('Tool Calls: 1')).toBeInTheDocument();
    });

    it('should render chips for tools activated by a bounded tool search', () => {
      const message: ChatMessageType = {
        role: 'assistant',
        content: 'Searching',
        discoveredTools: [{ name: 'mcp-grafana_alerting_rules_read', description: 'Read alert rules' }],
      };

      render(<ChatMessage message={message} />);

      expect(screen.getByLabelText('Discovered tools')).toBeInTheDocument();
      expect(screen.getByTestId('data-testid chat-discovered-tool-chip-mcp-grafana_alerting_rules_read')).toBeInTheDocument();
    });

    it('should not render the discovered tools row when the agent searched nothing', () => {
      const message: ChatMessageType = {
        role: 'assistant',
        content: 'Just text response',
      };

      render(<ChatMessage message={message} />);

      expect(screen.queryByLabelText('Discovered tools')).not.toBeInTheDocument();
    });

    it('should not render tool calls section when no tool calls', () => {
      const message: ChatMessageType = {
        role: 'assistant',
        content: 'Just text response',
      };

      render(<ChatMessage message={message} />);

      expect(screen.queryByTestId('tool-calls-section')).not.toBeInTheDocument();
    });

    it('should hide approval action buttons after approval is resolved', () => {
      const message: ChatMessageType = {
        role: 'assistant',
        content: 'Waiting on approval',
        approvals: [
          {
            approvalId: 'tc_1',
            toolCallId: 'tc_1',
            toolName: 'grafana_alerting_manage_rules',
            risk: 'destructive',
            reason: 'Tool is destructive',
            arguments: '{}',
            decision: 'approved',
            resolvedAt: '2026-05-29T12:00:00Z',
          },
        ],
      };

      render(<ChatMessage message={message} onResolveApproval={jest.fn()} />);

      expect(screen.getByText('Approval resolved: grafana_alerting_manage_rules')).toBeInTheDocument();
      expect(screen.getByText('approved')).toBeInTheDocument();
      expect(screen.queryByText('Approve')).not.toBeInTheDocument();
      expect(screen.queryByText('Reject')).not.toBeInTheDocument();
    });

    it('should collapse evidence details by default', () => {
      const message: ChatMessageType = {
        role: 'assistant',
        content: 'Done',
        evidence: [
          {
            id: 'tc_1',
            title: 'Evidence from grafana query loki logs',
            summary: '{"large":"raw payload"}',
          },
        ],
      };

      render(<ChatMessage message={message} />);

      expect(screen.getByText('Evidence')).toBeInTheDocument();
      expect(screen.getByText('1 collected')).toBeInTheDocument();
      expect(screen.queryByText('Evidence from grafana query loki logs')).not.toBeInTheDocument();
      expect(screen.queryByText('{"large":"raw payload"}')).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /Evidence 1 collected/i }));

      expect(screen.getByText('Evidence from grafana query loki logs')).toBeInTheDocument();
      expect(screen.getByText('{"large":"raw payload"}')).toBeInTheDocument();
    });

    it('should offer approve this time and approve for session for pending approvals', () => {
      const onResolveApproval = jest.fn();
      const message: ChatMessageType = {
        role: 'assistant',
        content: 'Waiting on approval',
        approvals: [
          {
            approvalId: 'tc_1',
            toolCallId: 'tc_1',
            toolName: 'grafana_alerting_manage_rules',
            risk: 'destructive',
            reason: 'Tool is destructive',
            arguments: '{}',
          },
        ],
      };

      render(<ChatMessage message={message} onResolveApproval={onResolveApproval} />);

      screen.getByText('Approve this time').click();
      expect(onResolveApproval).toHaveBeenCalledWith(message.approvals?.[0], 'approved', 'once');

      screen.getByText('Approve for session').click();
      expect(onResolveApproval).toHaveBeenCalledWith(message.approvals?.[0], 'approved', 'always');
    });
  });

  describe('thinking state', () => {
    it('should show thinking indicator when generating and no content', () => {
      const message: ChatMessageType = {
        role: 'assistant',
        content: '',
      };

      render(<ChatMessage message={message} isGenerating={true} isLastMessage={true} />);

      expect(screen.getByText('Thinking...')).toBeInTheDocument();
    });

    it('should not show thinking when content is present', () => {
      const message: ChatMessageType = {
        role: 'assistant',
        content: 'Some content',
      };

      render(<ChatMessage message={message} isGenerating={true} isLastMessage={true} />);

      expect(screen.queryByText('Thinking...')).not.toBeInTheDocument();
    });

    it('should not show thinking when not generating', () => {
      const message: ChatMessageType = {
        role: 'assistant',
        content: '',
      };

      render(<ChatMessage message={message} isGenerating={false} isLastMessage={true} />);

      expect(screen.queryByText('Thinking...')).not.toBeInTheDocument();
    });

    it('should not show thinking when not last message', () => {
      const message: ChatMessageType = {
        role: 'assistant',
        content: '',
      };

      render(<ChatMessage message={message} isGenerating={true} isLastMessage={false} />);

      expect(screen.queryByText('Thinking...')).not.toBeInTheDocument();
    });

    it('should show thinking indicator when no content is present', () => {
      const message: ChatMessageType = {
        role: 'assistant',
        content: '',
      };

      render(<ChatMessage message={message} isGenerating={true} isLastMessage={true} />);

      expect(screen.getByText('Thinking...')).toBeInTheDocument();
    });

    it('should show content and hide thinking when content arrives', () => {
      const message: ChatMessageType = {
        role: 'assistant',
        content: 'Here is the answer',
      };

      render(<ChatMessage message={message} isGenerating={true} isLastMessage={true} />);

      expect(screen.queryByText('Thinking...')).not.toBeInTheDocument();
      expect(screen.getByTestId('markdown-content')).toBeInTheDocument();
    });

    it('should show content and hide thinking when content is present', () => {
      const message: ChatMessageType = {
        role: 'assistant',
        content: 'Here is the answer',
      };

      render(<ChatMessage message={message} isGenerating={true} isLastMessage={true} />);

      expect(screen.getByTestId('markdown-content')).toBeInTheDocument();
      expect(screen.queryByText('Thinking...')).not.toBeInTheDocument();
    });

    it('should not show thinking when generation completes with no content', () => {
      const message: ChatMessageType = {
        role: 'assistant',
        content: '',
      };

      render(<ChatMessage message={message} isGenerating={false} isLastMessage={true} />);

      expect(screen.queryByText('Thinking...')).not.toBeInTheDocument();
    });
  });

  describe('animations', () => {
    it('should have slide-in animation for user messages', () => {
      const message: ChatMessageType = {
        role: 'user',
        content: 'Test',
      };

      const { container } = render(<ChatMessage message={message} />);

      expect(container.querySelector('.animate-slideIn')).toBeInTheDocument();
    });

    it('should have fade-in animation for assistant messages', () => {
      const message: ChatMessageType = {
        role: 'assistant',
        content: 'Test',
      };

      const { container } = render(<ChatMessage message={message} />);

      expect(container.querySelector('.animate-fadeIn')).toBeInTheDocument();
    });
  });

  describe('accessibility', () => {
    it('should have focusable message container for user messages', () => {
      const message: ChatMessageType = {
        role: 'user',
        content: 'Test',
      };

      const { container } = render(<ChatMessage message={message} />);

      const focusableElement = container.querySelector('[tabindex="0"]');
      expect(focusableElement).toBeInTheDocument();
    });

    it('should have focusable message container for assistant messages', () => {
      const message: ChatMessageType = {
        role: 'assistant',
        content: 'Test',
      };

      const { container } = render(<ChatMessage message={message} />);

      const focusableElement = container.querySelector('[tabindex="0"]');
      expect(focusableElement).toBeInTheDocument();
    });

    it('should have screen reader only text for user messages', () => {
      const message: ChatMessageType = {
        role: 'user',
        content: 'Test',
      };

      render(<ChatMessage message={message} />);

      expect(screen.getByText('User message', { selector: '.sr-only' })).toBeInTheDocument();
    });

    it('should have screen reader only text for assistant messages', () => {
      const message: ChatMessageType = {
        role: 'assistant',
        content: 'Test',
      };

      render(<ChatMessage message={message} />);

      expect(screen.getByText('Assistant message', { selector: '.sr-only' })).toBeInTheDocument();
    });
  });

  describe('error and retry', () => {
    it('should render the error message when message.error is set', () => {
      const message: ChatMessageType = {
        role: 'assistant',
        content: '',
        error: 'The data is currently unavailable',
      };

      render(<ChatMessage message={message} />);

      expect(screen.getByText('The data is currently unavailable')).toBeInTheDocument();
    });

    it('should render a Retry button for the last message and invoke onRetry', () => {
      const message: ChatMessageType = {
        role: 'assistant',
        content: '',
        error: 'Run failed',
      };
      const onRetry = jest.fn();

      render(<ChatMessage message={message} isLastMessage={true} onRetry={onRetry} />);

      const retryButton = screen.getByTestId('data-testid chat-retry-button');
      fireEvent.click(retryButton);
      expect(onRetry).toHaveBeenCalledTimes(1);
    });

    it('should not render a Retry button for non-last messages', () => {
      const message: ChatMessageType = {
        role: 'assistant',
        content: '',
        error: 'Run failed',
      };

      render(<ChatMessage message={message} isLastMessage={false} onRetry={jest.fn()} />);

      expect(screen.queryByTestId('data-testid chat-retry-button')).not.toBeInTheDocument();
    });
  });
});

describe('ChatMessage answer chrome', () => {
  it('renders tool steps as chips and keeps the raw calls behind a disclosure', () => {
    const message: ChatMessageType = {
      role: 'assistant',
      content: 'The answer',
      toolCalls: [
        { name: 'query_prometheus', arguments: '{}', running: false },
        { name: 'query_loki', arguments: '{}', running: false },
        { name: 'do_thing', arguments: '{}', running: false },
      ],
    };

    render(<ChatMessage message={message} />);

    expect(screen.getByText('Queried Prometheus')).toBeInTheDocument();
    expect(screen.getByText('Searched Loki')).toBeInTheDocument();
    expect(screen.getByText('Ran do_thing')).toBeInTheDocument();
    expect(screen.queryByTestId('tool-calls-section')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Show raw'));

    expect(screen.getByTestId('tool-calls-section')).toBeInTheDocument();
  });

  it('renders follow-up suggestions that only fill the composer', () => {
    const onPick = jest.fn();
    const message: ChatMessageType = {
      role: 'assistant',
      content: 'The answer',
      finalReport: { summary: 'done', nextSteps: ['Check the error rate', 'Open the dashboard'] },
    };

    render(<ChatMessage message={message} onFollowUpPick={onPick} />);
    fireEvent.click(screen.getByText('Check the error rate'));

    expect(onPick).toHaveBeenCalledWith('Check the error rate');
  });
});
