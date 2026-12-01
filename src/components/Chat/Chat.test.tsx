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

    expect(screen.queryByTestId('pane-slot')).not.toBeInTheDocument();
    expect(screen.getByTestId('chat-slot')).toBeInTheDocument();
  });

  it('renders the rail and the pane as workspace drawers below 768px', () => {
    mockViewport(true);
    render(
      <WorkspaceLayout {...slots()} railOpen paneOpen onToggleRail={noop} onTogglePane={noop} />
    );

    expect(screen.getByRole('dialog', { name: /chat history/i })).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: /workspace pane/i })).toBeInTheDocument();
    expect(screen.getByTestId('chat-slot')).toBeInTheDocument();
  });
});
