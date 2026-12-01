/**
 * Unit tests for the Chat page surface state.
 *
 * The surface derives from `showSidePanel`, the state that already decides
 * whether a Grafana page is shown beside chat. `useSidePanelState` is mocked
 * so each test can drive that state directly.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';

import { Chat } from './Chat';
import type { AppPluginSettings } from '../../types/plugin';

let mockShowSidePanel = false;
let mockIsWideViewport = true;
let mockSceneShowSidePanel: boolean | undefined;

jest.mock('@grafana/ui', () => ({
  Alert: ({ children }: { children?: React.ReactNode }) => <div role="alert">{children}</div>,
  useTheme2: () => ({ colors: { background: { canvas: '#000000' } } }),
}));

jest.mock('./hooks/useEmbeddingAllowed', () => ({
  useEmbeddingAllowed: () => true,
}));

jest.mock('./hooks/useChat', () => ({
  useChat: () => ({
    chatHistory: [],
    currentInput: '',
    isGenerating: false,
    chatContainerRef: { current: null },
    setCurrentInput: jest.fn(),
    sendMessage: jest.fn(),
    retryLastMessage: jest.fn(),
    handleKeyPress: jest.fn(),
    clearChat: jest.fn(),
    sessionManager: {
      sessions: [],
      currentSessionId: null,
    },
    bottomSpacerRef: { current: null },
    detectedPageRefs: [],
    messageQueue: [],
    stopGeneration: jest.fn(),
    resolveApproval: jest.fn(),
  }),
}));

jest.mock('./hooks/useSidePanelState', () => ({
  useSidePanelState: () => ({
    isOpen: mockShowSidePanel,
    visiblePageRefs: mockShowSidePanel ? [{ url: 'https://example.test/d/abc', messageIndex: 0 }] : [],
    showSidePanel: mockShowSidePanel,
    handleRemoveTab: jest.fn(),
    handleClose: jest.fn(),
  }),
}));

jest.mock('./hooks/useIsWideViewport', () => ({
  useIsWideViewport: () => mockIsWideViewport,
}));

jest.mock('./hooks/useChatScene', () => ({
  useChatScene: (showSidePanel: boolean, chatState: { rightSlot?: React.ReactNode }) => {
    mockSceneShowSidePanel = showSidePanel;
    return {
      scene: { Component: () => <div data-testid="chat-scene">{chatState.rightSlot}</div> },
      error: null,
    };
  },
}));

jest.mock('./components', () => ({
  SessionSidebar: ({ docked, isOpen }: { docked?: boolean; isOpen?: boolean }) => (
    <nav data-testid="session-sidebar" data-docked={String(docked)} data-open={String(isOpen)} />
  ),
  NewChatButton: () => null,
  HistoryButton: ({ onClick }: { onClick?: () => void }) => (
    <button data-testid="history-button" onClick={onClick} />
  ),
  SaveToMemoryButton: () => null,
  ModelSelector: () => null,
  McpConnectionsButton: () => null,
}));

jest.mock('../../services/llmModels', () => ({
  listLLMModelOptions: jest.fn().mockResolvedValue([]),
  formatModelLabel: (value: string) => value,
  formatModelSelectionLabel: (value: string) => value,
}));

jest.mock('../../services/skillsClient', () => ({
  listSkills: jest.fn().mockResolvedValue([]),
  toSkillCommands: () => [],
}));

const pluginSettings: AppPluginSettings = {
  kioskModeEnabled: true,
  chatPanelPosition: 'right',
  mcpServers: [],
};

function chatElement(options: { readOnly?: boolean } = {}) {
  return (
    <Chat
      pluginSettings={pluginSettings}
      readOnly={options.readOnly}
      sessionIdFromUrl={null}
      onSessionIdChange={jest.fn()}
    />
  );
}

async function renderChat(options: { readOnly?: boolean } = {}) {
  let result: ReturnType<typeof render> | undefined;
  await act(async () => {
    result = render(chatElement(options));
  });
  return result!;
}

describe('Chat surface', () => {
  afterEach(() => {
    mockShowSidePanel = false;
    mockIsWideViewport = true;
    mockSceneShowSidePanel = undefined;
  });

  it('reports data-chat-surface="inline" when no page is shown beside chat', async () => {
    mockShowSidePanel = false;

    await renderChat();

    const main = screen.getByRole('main');
    expect(main).toHaveAttribute('data-chat-surface', 'inline');
  });

  it('reports data-chat-surface="docked" when a page is shown beside chat', async () => {
    mockShowSidePanel = true;

    await renderChat();

    const main = screen.getByRole('main');
    expect(main).toHaveAttribute('data-chat-surface', 'docked');
  });

  it('keeps the main landmark and the split layout for both surfaces', async () => {
    mockShowSidePanel = false;
    const inline = await renderChat();
    expect(screen.getByRole('main')).toHaveAttribute('aria-label', 'Chat interface');
    expect(inline.container.querySelector('[data-plugin-split-layout]')).not.toBeNull();
    inline.unmount();

    mockShowSidePanel = true;
    const docked = await renderChat();
    expect(screen.getByRole('main')).toHaveAttribute('aria-label', 'Chat interface');
    expect(docked.container.querySelector('[data-plugin-split-layout]')).not.toBeNull();
  });

  it('stays inline in a read-only view with no page', async () => {
    mockShowSidePanel = false;

    await renderChat({ readOnly: true });

    expect(screen.getByRole('main')).toHaveAttribute('data-chat-surface', 'inline');
  });
});

describe('Chat surface at narrow widths', () => {
  afterEach(() => {
    mockShowSidePanel = false;
    mockIsWideViewport = true;
    mockSceneShowSidePanel = undefined;
  });

  it('reports the sidebar as docked above the 768px breakpoint', async () => {
    mockIsWideViewport = true;

    await renderChat();

    expect(screen.getByTestId('session-sidebar')).toHaveAttribute('data-docked', 'true');
  });

  it('reports the sidebar as undocked below the 768px breakpoint', async () => {
    mockIsWideViewport = false;

    await renderChat();

    expect(screen.getByTestId('session-sidebar')).toHaveAttribute('data-docked', 'false');
  });

  it('keeps the drawer closed below the breakpoint until the history control opens it', async () => {
    mockIsWideViewport = false;

    await renderChat();

    const sidebar = screen.getByTestId('session-sidebar');
    expect(sidebar).toHaveAttribute('data-open', 'false');

    fireEvent.click(screen.getByTestId('history-button'));

    expect(screen.getByTestId('session-sidebar')).toHaveAttribute('data-open', 'true');
  });

  it('re-docks the sidebar when the viewport widens', async () => {
    mockIsWideViewport = false;
    const view = await renderChat();
    expect(screen.getByTestId('session-sidebar')).toHaveAttribute('data-docked', 'false');

    mockIsWideViewport = true;
    await act(async () => {
      view.rerender(chatElement());
    });

    expect(screen.getByTestId('session-sidebar')).toHaveAttribute('data-docked', 'true');
    expect(screen.getByTestId('session-sidebar')).toHaveAttribute('data-open', 'true');
  });

  it('closes the drawer when the viewport narrows, so no overlay is left over chat', async () => {
    mockIsWideViewport = true;
    const view = await renderChat();
    expect(screen.getByTestId('session-sidebar')).toHaveAttribute('data-open', 'true');

    mockIsWideViewport = false;
    await act(async () => {
      view.rerender(chatElement());
    });

    expect(screen.getByTestId('session-sidebar')).toHaveAttribute('data-docked', 'false');
    expect(screen.getByTestId('session-sidebar')).toHaveAttribute('data-open', 'false');
  });

  it('hides the page panel below the breakpoint so chat keeps its width', async () => {
    mockShowSidePanel = true;
    mockIsWideViewport = false;

    await renderChat();

    expect(mockSceneShowSidePanel).toBe(false);
    // Slice 1 state is unchanged: a page ref still means the docked surface.
    expect(screen.getByRole('main')).toHaveAttribute('data-chat-surface', 'docked');
  });

  it('keeps the two-pane split above the breakpoint', async () => {
    mockShowSidePanel = true;
    mockIsWideViewport = true;

    await renderChat();

    expect(mockSceneShowSidePanel).toBe(true);
    expect(screen.getByRole('main')).toHaveAttribute('data-chat-surface', 'docked');
  });
});

describe('useIsWideViewport', () => {
  const realHook = jest.requireActual<typeof import('./hooks/useIsWideViewport')>(
    './hooks/useIsWideViewport'
  );
  const originalMatchMedia = window.matchMedia;

  function installMatchMedia(matches: boolean) {
    const listeners = new Set<() => void>();
    const mql = {
      matches,
      media: realHook.CHAT_WIDE_VIEWPORT_QUERY,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: (_event: string, listener: () => void) => {
        listeners.add(listener);
      },
      removeEventListener: (_event: string, listener: () => void) => {
        listeners.delete(listener);
      },
      dispatchEvent: jest.fn(),
      emitChange() {
        listeners.forEach((listener) => listener());
      },
    };
    window.matchMedia = jest.fn(() => mql) as unknown as typeof window.matchMedia;
    return mql;
  }

  function Probe() {
    return <span data-testid="wide">{String(realHook.useIsWideViewport())}</span>;
  }

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it('uses the 768px min-width query', () => {
    expect(realHook.CHAT_WIDE_VIEWPORT_QUERY).toBe('(min-width: 768px)');
  });

  it('is false when the query does not match', () => {
    installMatchMedia(false);

    render(<Probe />);

    expect(screen.getByTestId('wide')).toHaveTextContent('false');
  });

  it('is true when the query matches', () => {
    installMatchMedia(true);

    render(<Probe />);

    expect(screen.getByTestId('wide')).toHaveTextContent('true');
  });

  it('follows the breakpoint when it is crossed', () => {
    const mql = installMatchMedia(false);
    render(<Probe />);
    expect(screen.getByTestId('wide')).toHaveTextContent('false');

    act(() => {
      mql.matches = true;
      mql.emitChange();
    });

    expect(screen.getByTestId('wide')).toHaveTextContent('true');
  });
});
