import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { WorkspaceLayout } from './components/Workspace/WorkspaceLayout';

function mockViewport(narrow: boolean) {
  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    matches: narrow,
    media: query,
    onchange: null,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    addListener: jest.fn(),
    removeListener: jest.fn(),
    dispatchEvent: jest.fn(),
  })) as unknown as typeof window.matchMedia;
}

const slots = () => ({
  rail: <div data-testid="rail-slot">rail</div>,
  chat: <div data-testid="chat-slot">chat</div>,
  pane: <div data-testid="pane-slot">pane</div>,
});

const noop = () => {};

function CounterPane() {
  const [count, setCount] = React.useState(0);
  return (
    <button data-testid="pane-counter" onClick={() => setCount((value) => value + 1)}>
      {count}
    </button>
  );
}

describe('Chat workspace shell', () => {
  afterEach(() => {
    // @ts-expect-error jsdom does not implement matchMedia
    delete window.matchMedia;
  });

  it('renders the workspace with all three areas when wide', () => {
    mockViewport(false);
    render(
      <WorkspaceLayout {...slots()} railOpen paneOpen onToggleRail={noop} onTogglePane={noop} />
    );

    expect(screen.getByTestId('rail-slot')).toBeInTheDocument();
    expect(screen.getByTestId('chat-slot')).toBeInTheDocument();
    expect(screen.getByTestId('pane-slot')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('toggles the workspace pane and keeps the chat mounted', () => {
    mockViewport(false);
    const onTogglePane = jest.fn();
    const { rerender } = render(
      <WorkspaceLayout {...slots()} railOpen paneOpen onToggleRail={noop} onTogglePane={onTogglePane} />
    );

    fireEvent.click(screen.getByTestId('workspace-toggle-pane'));
    expect(onTogglePane).toHaveBeenCalledTimes(1);

    rerender(<WorkspaceLayout {...slots()} railOpen paneOpen={false} onToggleRail={noop} onTogglePane={onTogglePane} />);

    // Collapsing must not unmount the pane: its selection and the embedded page
    // have to survive a reopen.
    expect(screen.getByTestId('pane-slot')).not.toBeVisible();
    expect(screen.getByTestId('chat-slot')).toBeInTheDocument();
  });

  it('renders the rail as a workspace drawer below 768px', () => {
    mockViewport(true);
    render(<WorkspaceLayout {...slots()} railOpen paneOpen={false} onToggleRail={noop} onTogglePane={noop} />);

    expect(screen.getByRole('dialog', { name: /chat history/i })).toBeInTheDocument();
    expect(screen.getByTestId('chat-slot')).toBeInTheDocument();
  });

  it('renders one workspace drawer at a time below 768px', () => {
    mockViewport(true);
    render(<WorkspaceLayout {...slots()} railOpen paneOpen onToggleRail={noop} onTogglePane={noop} />);

    expect(screen.queryByRole('dialog', { name: /chat history/i })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: /workspace pane/i })).toBeInTheDocument();
    expect(screen.getByTestId('chat-slot')).toBeInTheDocument();
  });
});

describe('Chat workspace pane state', () => {
  afterEach(() => {
    // @ts-expect-error jsdom does not implement matchMedia
    delete window.matchMedia;
  });

  it('keeps the pane state across a collapse and reopen', () => {
    mockViewport(false);
    const slotsWithCounter = { ...slots(), pane: <CounterPane /> };
    const { rerender } = render(
      <WorkspaceLayout {...slotsWithCounter} railOpen paneOpen onToggleRail={noop} onTogglePane={noop} />
    );

    fireEvent.click(screen.getByTestId('pane-counter'));
    expect(screen.getByTestId('pane-counter')).toHaveTextContent('1');

    rerender(<WorkspaceLayout {...slotsWithCounter} railOpen paneOpen={false} onToggleRail={noop} onTogglePane={noop} />);
    rerender(<WorkspaceLayout {...slotsWithCounter} railOpen paneOpen onToggleRail={noop} onTogglePane={noop} />);

    expect(screen.getByTestId('pane-counter')).toHaveTextContent('1');
  });
});
