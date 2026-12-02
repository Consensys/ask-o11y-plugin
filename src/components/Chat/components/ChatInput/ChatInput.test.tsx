/**
 * Unit tests for ChatInput component
 */

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { ChatInput, ChatInputRef } from './ChatInput';
import { buildRunOverrides, composeRunMessage } from './composerModes';
import type { ContextAttachment } from './contextSources';

// Mock Grafana UI
const mockTheme = {
  isDark: false,
  colors: {
    text: {
      primary: '#000',
      secondary: '#666',
      disabled: '#999',
    },
    background: {
      primary: '#fff',
      secondary: '#f5f5f5',
      canvas: '#fafafa',
    },
    border: {
      weak: '#ddd',
    },
    primary: {
      main: '#3871dc',
      contrastText: '#ffffff',
      transparent: 'rgba(56, 113, 220, 0.2)',
    },
    error: {
      main: '#e02f44',
    },
    warning: {
      main: '#ff9830',
    },
    action: {
      hover: 'rgba(204, 204, 220, 0.12)',
    },
  },
  spacing: (factor: number) => `${factor * 8}px`,
  shape: {
    radius: {
      default: '4px',
      sm: '2px',
      pill: '999px',
    },
  },
  shadows: {
    z3: '0 4px 8px rgba(0, 0, 0, 0.2)',
  },
  typography: {
    fontFamilyMonospace: 'monospace',
    bodySmall: {
      fontSize: '12px',
    },
  },
};

jest.mock('./contextSources', () => ({
  loadContextSources: jest.fn().mockResolvedValue({
    datasources: [{ id: 'datasource:prom', kind: 'datasource', label: 'Prometheus', datasourceUid: 'prom' }],
    dashboards: [{ id: 'dashboard:d1', kind: 'dashboard', label: 'Service overview' }],
    labels: [{ id: 'label:prom:cluster', kind: 'label', label: 'cluster', datasourceUid: 'prom' }],
  }),
}));

jest.mock('@grafana/ui', () => ({
  useTheme2: () => mockTheme,
  useStyles2: (getStyles: (theme: any) => any) => getStyles(mockTheme),
  Icon: ({ name }: { name: string }) => <span data-testid={`icon-${name}`}>{name}</span>,
  Alert: ({ severity, title, children }: { severity: string; title: string; children: React.ReactNode }) => (
    <div data-testid={`alert-${severity}`} role="alert">
      <strong>{title}</strong>
      <span>{children}</span>
    </div>
  ),
}));

// Mock ValidationService
jest.mock('../../../../services/validation', () => ({
  ValidationService: {
    validateChatInput: jest.fn((input: string) => {
      if (input.length > 50000) {
        throw new Error('Input too long');
      }
      return input;
    }),
  },
}));

describe('ChatInput', () => {
  const mockSetCurrentInput = jest.fn();
  const mockSendMessage = jest.fn();
  const mockHandleKeyPress = jest.fn();

  const mockStopGeneration = jest.fn();

  const defaultProps = {
    currentInput: '',
    isGenerating: false,
    setCurrentInput: mockSetCurrentInput,
    sendMessage: mockSendMessage,
    handleKeyPress: mockHandleKeyPress,
    queuedMessageCount: 0,
    onStopGeneration: mockStopGeneration,
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('rendering', () => {
    it('should render the textarea', () => {
      render(<ChatInput {...defaultProps} />);
      expect(
        screen.getByPlaceholderText('Ask me anything about your metrics, logs, or observability...')
      ).toBeInTheDocument();
    });

    it('should render the send button', () => {
      render(<ChatInput {...defaultProps} />);
      expect(screen.getByLabelText('Send message (Enter)')).toBeInTheDocument();
    });

    it('should render rightSlot when provided', () => {
      render(<ChatInput {...defaultProps} rightSlot={<span data-testid="right-slot">Slot</span>} />);
      expect(screen.getByTestId('right-slot')).toBeInTheDocument();
    });
  });

  describe('input handling', () => {
    it('should call setCurrentInput when typing', () => {
      render(<ChatInput {...defaultProps} />);

      const textarea = screen.getByPlaceholderText('Ask me anything about your metrics, logs, or observability...');
      fireEvent.change(textarea, { target: { value: 'Hello' } });

      expect(mockSetCurrentInput).toHaveBeenCalledWith('Hello');
    });

    it('should display current input value', () => {
      render(<ChatInput {...defaultProps} currentInput="Test message" />);

      const textarea = screen.getByPlaceholderText(
        'Ask me anything about your metrics, logs, or observability...'
      ) as HTMLTextAreaElement;
      expect(textarea.value).toBe('Test message');
    });
  });

  describe('send button', () => {
    it('should call sendMessage when clicked', () => {
      render(<ChatInput {...defaultProps} currentInput="Hello" />);

      const sendButton = screen.getByLabelText('Send message (Enter)');
      fireEvent.click(sendButton);

      expect(mockSendMessage).toHaveBeenCalled();
    });

    it('should be enabled during generation when input has content (queues message)', () => {
      render(<ChatInput {...defaultProps} isGenerating={true} currentInput="Hello" />);

      const sendButton = screen.getByLabelText('Send message (Enter)');
      expect(sendButton).not.toBeDisabled();
    });

    it('should be disabled when input is empty', () => {
      render(<ChatInput {...defaultProps} currentInput="" />);

      const sendButton = screen.getByLabelText('Send message (Enter)');
      expect(sendButton).toBeDisabled();
    });

    it('should be enabled when input has content and not generating', () => {
      render(<ChatInput {...defaultProps} currentInput="Hello" />);

      const sendButton = screen.getByLabelText('Send message (Enter)');
      expect(sendButton).not.toBeDisabled();
    });
  });

  describe('keyboard handling', () => {
    it('should call handleKeyPress on key down', () => {
      render(<ChatInput {...defaultProps} currentInput="Hello" />);

      const textarea = screen.getByPlaceholderText('Ask me anything about your metrics, logs, or observability...');
      fireEvent.keyDown(textarea, { key: 'Enter' });

      expect(mockHandleKeyPress).toHaveBeenCalled();
    });

    it('should NOT call handleKeyPress for Shift+Enter (allows newline)', () => {
      render(<ChatInput {...defaultProps} currentInput="Hello" />);

      const textarea = screen.getByPlaceholderText('Ask me anything about your metrics, logs, or observability...');
      fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: true });

      // Shift+Enter should NOT trigger handleKeyPress - it should allow default behavior (newline)
      expect(mockHandleKeyPress).not.toHaveBeenCalled();
    });
  });

  describe('imperative handle (ref)', () => {
    it('should expose focus method', () => {
      const ref = React.createRef<ChatInputRef>();
      render(<ChatInput {...defaultProps} ref={ref} />);

      expect(ref.current).toHaveProperty('focus');
      expect(typeof ref.current?.focus).toBe('function');
    });

    it('should focus the textarea when focus is called', () => {
      const ref = React.createRef<ChatInputRef>();
      render(<ChatInput {...defaultProps} ref={ref} />);

      const textarea = screen.getByPlaceholderText('Ask me anything about your metrics, logs, or observability...');
      ref.current?.focus();

      expect(document.activeElement).toBe(textarea);
    });

    it('should preserve cursor position when focus is called', () => {
      const ref = React.createRef<ChatInputRef>();
      render(<ChatInput {...defaultProps} currentInput="Hello World" ref={ref} />);

      const textarea = screen.getByPlaceholderText(
        'Ask me anything about your metrics, logs, or observability...'
      ) as HTMLTextAreaElement;

      // Set cursor position to middle of text
      textarea.setSelectionRange(5, 5);
      expect(textarea.selectionStart).toBe(5);

      // Focus should not move cursor
      ref.current?.focus();

      // Cursor should remain at position 5
      expect(textarea.selectionStart).toBe(5);
    });
  });

  describe('styling', () => {
    it('should render gradient border wrapper around input', () => {
      render(<ChatInput {...defaultProps} />);
      const textarea = screen.getByPlaceholderText('Ask me anything about your metrics, logs, or observability...');
      // Textarea should be nested inside the gradient inner container (parent) and wrapper (grandparent)
      const innerContainer = textarea.closest('div');
      expect(innerContainer).toBeInTheDocument();
      const wrapperContainer = innerContainer?.parentElement;
      expect(wrapperContainer).toBeInTheDocument();
    });
  });

  describe('auto-resize', () => {
    it('should auto-resize on input change', () => {
      render(<ChatInput {...defaultProps} />);

      const textarea = screen.getByPlaceholderText(
        'Ask me anything about your metrics, logs, or observability...'
      ) as HTMLTextAreaElement;

      // Simulate typing multiline content
      fireEvent.change(textarea, { target: { value: 'Line 1\nLine 2\nLine 3' } });

      // The component should handle auto-resize internally
      expect(mockSetCurrentInput).toHaveBeenCalledWith('Line 1\nLine 2\nLine 3');
    });
  });

  describe('stop button', () => {
    it('should show stop button during generation', () => {
      render(<ChatInput {...defaultProps} isGenerating={true} />);

      expect(screen.getByLabelText('Stop generating')).toBeInTheDocument();
    });

    it('should hide stop button when not generating', () => {
      render(<ChatInput {...defaultProps} isGenerating={false} />);

      expect(screen.queryByLabelText('Stop generating')).not.toBeInTheDocument();
    });

    it('should call onStopGeneration when clicked', () => {
      render(<ChatInput {...defaultProps} isGenerating={true} />);

      fireEvent.click(screen.getByLabelText('Stop generating'));
      expect(mockStopGeneration).toHaveBeenCalled();
    });
  });

  describe('message queue', () => {
    it('should not disable textarea during generation', () => {
      render(<ChatInput {...defaultProps} isGenerating={true} />);

      const textarea = screen.getByPlaceholderText('Ask me anything about your metrics, logs, or observability...');
      expect(textarea).not.toBeDisabled();
    });

    it('should show queue indicator when messages are queued', () => {
      render(<ChatInput {...defaultProps} queuedMessageCount={2} />);

      expect(screen.getByTestId('chat-queue-indicator')).toBeInTheDocument();
      expect(screen.getByText(/2 queued/)).toBeInTheDocument();
    });

    it('should hide queue indicator when no messages queued', () => {
      render(<ChatInput {...defaultProps} queuedMessageCount={0} />);

      expect(screen.queryByTestId('chat-queue-indicator')).not.toBeInTheDocument();
    });

    it('should update aria-label during generation to indicate queuing', () => {
      render(<ChatInput {...defaultProps} isGenerating={true} />);

      const textarea = screen.getByLabelText('Chat input (message will be queued)');
      expect(textarea).toBeInTheDocument();
    });
  });
});

describe('ChatInput slash commands', () => {
  const skillCommands = [
    { name: 'querying-profiles', description: 'Analyzes profiling data.' },
    { name: 'analyzing-cloudwatch', description: 'Queries CloudWatch metrics.' },
    { name: 'building-dashboards', description: 'Builds dashboards panel by panel.' },
  ];

  const renderInput = (props: Partial<React.ComponentProps<typeof ChatInput>> = {}) =>
    render(
      <ChatInput
        currentInput=""
        isGenerating={false}
        setCurrentInput={jest.fn()}
        sendMessage={jest.fn()}
        handleKeyPress={jest.fn()}
        queuedMessageCount={0}
        skillCommands={skillCommands}
        {...props}
      />
    );

  it('shows the command hint in the placeholder when skills exist', () => {
    renderInput();
    expect(screen.getByLabelText('Chat input').getAttribute('placeholder')).toContain('type / to pick a skill');
  });

  it('opens the skill menu when typing a slash', () => {
    const setCurrentInput = jest.fn();
    renderInput({ currentInput: '/', setCurrentInput });
    expect(screen.getByTestId('data-testid chat-skill-command-menu')).toBeInTheDocument();
    expect(screen.getByTestId('data-testid chat-skill-command-item-querying-profiles')).toBeInTheDocument();
    expect(screen.getByTestId('data-testid chat-skill-command-item-analyzing-cloudwatch')).toBeInTheDocument();
  });

  it('does not open the menu without skill commands', () => {
    renderInput({ currentInput: '/', skillCommands: [] });
    expect(screen.queryByTestId('data-testid chat-skill-command-menu')).not.toBeInTheDocument();
  });

  it('filters the menu by the typed token', () => {
    renderInput({ currentInput: '/analyz' });
    expect(screen.queryByTestId('data-testid chat-skill-command-item-querying-profiles')).not.toBeInTheDocument();
    expect(screen.getByTestId('data-testid chat-skill-command-item-analyzing-cloudwatch')).toBeInTheDocument();
  });

  it('closes the menu once a space follows the command', () => {
    renderInput({ currentInput: '/querying-profiles ' });
    expect(screen.queryByTestId('data-testid chat-skill-command-menu')).not.toBeInTheDocument();
  });

  it('completes the active command on Enter and shows the skill chip', () => {
    const setCurrentInput = jest.fn();
    renderInput({ currentInput: '/querying', setCurrentInput });

    fireEvent.keyDown(screen.getByLabelText('Chat input'), { key: 'Enter' });
    expect(setCurrentInput).toHaveBeenCalledWith('/querying-profiles ');

    // Committed skill is visible as a chip above the textarea.
    renderInput({ currentInput: '/querying-profiles find hot functions' });
    expect(screen.getByTestId('data-testid chat-active-skill-querying-profiles')).toBeInTheDocument();
    expect(screen.getByTestId('data-testid chat-active-skill-querying-profiles')).toHaveTextContent(
      'Skill: querying-profiles'
    );
  });

  it('moves the active option with arrow keys and completes on Tab', () => {
    const setCurrentInput = jest.fn();
    renderInput({ currentInput: '/', setCurrentInput });

    const textarea = screen.getByLabelText('Chat input');
    fireEvent.keyDown(textarea, { key: 'ArrowDown' });
    fireEvent.keyDown(textarea, { key: 'Tab' });
    expect(setCurrentInput).toHaveBeenCalledWith('/analyzing-cloudwatch ');
  });

  it('dismisses the menu on Escape', () => {
    renderInput({ currentInput: '/' });
    fireEvent.keyDown(screen.getByLabelText('Chat input'), { key: 'Escape' });
    expect(screen.queryByTestId('data-testid chat-skill-command-menu')).not.toBeInTheDocument();
  });

  it('completes a command on click', () => {
    const setCurrentInput = jest.fn();
    renderInput({ currentInput: '/build', setCurrentInput });
    fireEvent.click(screen.getByTestId('data-testid chat-skill-command-item-building-dashboards'));
    expect(setCurrentInput).toHaveBeenCalledWith('/building-dashboards ');
  });

  it('does not treat a non-skill slash token as a command chip', () => {
    renderInput({ currentInput: '/etc/hosts is failing' });
    expect(screen.queryByTestId(/chat-active-skill-/)).not.toBeInTheDocument();
  });
});

describe('ChatInput slash menu portal', () => {
  // Regression guard: the menu must escape the overflow:hidden wrappers
  // around the chat input area (it was clipped/hidden behind the messages).
  it('renders the menu in a body portal with fixed positioning', () => {
    render(
      <ChatInput
        currentInput="/"
        isGenerating={false}
        setCurrentInput={jest.fn()}
        sendMessage={jest.fn()}
        handleKeyPress={jest.fn()}
        queuedMessageCount={0}
        skillCommands={[{ name: 'querying-profiles', description: 'Analyzes profiling data.' }]}
      />
    );
    const menu = screen.getByTestId('data-testid chat-skill-command-menu');
    expect(menu.parentElement).toBe(document.body);
    expect(menu.style.position).toBe('fixed');
    expect(menu.style.zIndex).toBe('1000');
  });
});

describe('composer mode, effort and context', () => {
  const baseProps = {
    currentInput: '',
    isGenerating: false,
    setCurrentInput: jest.fn(),
    sendMessage: jest.fn(),
    handleKeyPress: jest.fn(),
    queuedMessageCount: 0,
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('reports every mode the user picks', () => {
    const onModeChange = jest.fn();
    render(<ChatInput {...baseProps} mode="chat" onModeChange={onModeChange} />);

    fireEvent.click(screen.getByRole('radio', { name: 'Investigate' }));
    expect(onModeChange).toHaveBeenLastCalledWith('investigate');
    fireEvent.click(screen.getByRole('radio', { name: 'Dashboard' }));
    expect(onModeChange).toHaveBeenLastCalledWith('dashboard');
    fireEvent.click(screen.getByRole('radio', { name: 'Learn' }));
    expect(onModeChange).toHaveBeenLastCalledWith('learn');
    fireEvent.click(screen.getByRole('radio', { name: 'Chat' }));
    expect(onModeChange).toHaveBeenLastCalledWith('chat');
  });

  it('reports the effort the user picks', () => {
    const onEffortChange = jest.fn();
    render(<ChatInput {...baseProps} effort="fast" onEffortChange={onEffortChange} />);

    fireEvent.click(screen.getByRole('radio', { name: 'Deep' }));
    expect(onEffortChange).toHaveBeenCalledWith('deep');
  });

  it('highlights the selected mode and effort with a filled pill', () => {
    render(
      <ChatInput {...baseProps} mode="investigate" effort="deep" onModeChange={jest.fn()} onEffortChange={jest.fn()} />
    );

    expect(screen.getByRole('radio', { name: 'Investigate' })).toHaveStyle({ backgroundColor: '#3871dc' });
    expect(screen.getByRole('radio', { name: 'Deep' })).toHaveStyle({ backgroundColor: '#3871dc' });
    expect(screen.getByRole('radio', { name: 'Chat' })).not.toHaveStyle({ backgroundColor: '#3871dc' });
    expect(screen.getByRole('radio', { name: 'Fast' })).not.toHaveStyle({ backgroundColor: '#3871dc' });
  });

  it('enables send when only context is attached', () => {
    render(
      <ChatInput
        {...baseProps}
        attachments={[{ id: 'datasource:prom', kind: 'datasource', label: 'Prometheus' }]}
        onAttachmentsChange={jest.fn()}
      />
    );

    expect(screen.getByLabelText('Send message (Enter)')).toBeEnabled();
  });

  it('attaches context from the @ picker and removes it from the chip', async () => {
    const onAttachmentsChange = jest.fn();
    const { rerender } = render(
      <ChatInput {...baseProps} attachments={[]} onAttachmentsChange={onAttachmentsChange} />
    );

    fireEvent.click(screen.getByLabelText('Add context'));
    fireEvent.click(await screen.findByText('Prometheus'));

    const attached = onAttachmentsChange.mock.calls[0][0] as ContextAttachment[];
    expect(attached).toEqual([expect.objectContaining({ kind: 'datasource', label: 'Prometheus' })]);

    rerender(<ChatInput {...baseProps} attachments={attached} onAttachmentsChange={onAttachmentsChange} />);
    fireEvent.click(screen.getByLabelText('Remove Prometheus'));

    expect(onAttachmentsChange).toHaveBeenLastCalledWith([]);
  });
});

describe('buildRunOverrides', () => {
  it('maps modes to skills and effort to the model slot', () => {
    expect(buildRunOverrides({ mode: 'investigate', effort: 'fast', selectedModel: 'auto' })).toEqual({
      skill: 'investigating-alerts',
      model: 'base',
    });
    expect(buildRunOverrides({ mode: 'dashboard', effort: 'fast', selectedModel: 'auto' }).skill).toBe(
      'building-dashboards'
    );
    expect(buildRunOverrides({ mode: 'learn', effort: 'fast', selectedModel: 'auto' }).skill).toBeUndefined();
    expect(buildRunOverrides({ mode: 'chat', effort: 'fast', selectedModel: 'auto' }).skill).toBeUndefined();
    expect(buildRunOverrides({ mode: 'chat', effort: 'deep', selectedModel: 'auto' }).model).toBe('large');
    expect(buildRunOverrides({ mode: 'chat', effort: 'deep', selectedModel: 'base' }).model).toBe('base');
  });
});

describe('composeRunMessage', () => {
  it('does not start a run when only the handoff prefix is pending', () => {
    expect(composeRunMessage({ input: '', attachments: [], contextPrefix: 'Context from Grafana: Service overview' })).toBeNull();
  });

  it('appends attachments and the handoff prefix after the user text', () => {
    expect(
      composeRunMessage({
        input: '/investigating-alerts why is the API slow?',
        attachments: [{ label: 'Prometheus' }],
        contextPrefix: 'Context from Grafana: Service overview',
      })
    ).toBe(
      '/investigating-alerts why is the API slow?\n\nContext: Prometheus · Context from Grafana: Service overview'
    );
  });

  it('sends only the attachment context when the user attached without typing', () => {
    expect(composeRunMessage({ input: '', attachments: [{ label: 'Prometheus' }] })).toBe('Context: Prometheus');
  });
});
