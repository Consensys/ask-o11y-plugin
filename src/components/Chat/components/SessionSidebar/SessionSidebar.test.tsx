/**
 * Unit tests for SessionSidebar utilities and helpers
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { groupSessions } from './sessionGroups';
import { SessionSidebar } from './SessionSidebar';
import type { SessionMetadata, UseSessionManagerReturn } from '../../hooks/useSessionManager';

jest.mock('../../../../services/backendSessionClient', () => ({
  getSession: jest.fn().mockResolvedValue({}),
  getSessionStats: jest.fn().mockResolvedValue({
    sessionId: 's',
    runCount: 0,
    totalIterations: 0,
    toolCallCount: 0,
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }),
}));

jest.mock('../../../../services/sessionShare', () => ({
  sessionShareService: { getSessionShares: jest.fn().mockResolvedValue([]) },
}));

jest.mock('../ShareDialog/ShareDialog', () => ({
  ShareDialog: () => null,
}));

jest.mock('@grafana/ui', () => ({
  useTheme2: () => ({
    isDark: false,
    colors: {
      background: { primary: '#fff', secondary: '#f5f5f5', canvas: '#fafafa' },
      text: { primary: '#000', secondary: '#666' },
      border: { weak: '#ddd' },
      primary: { main: '#7c3aed' },
      error: { main: '#e02f44' },
    },
    spacing: (factor: number) => `${factor * 8}px`,
  }),
  Icon: ({ name }: { name: string }) => <span data-icon={name} />,
  ConfirmModal: () => null,
  Alert: ({ title, children }: { title?: string; children?: React.ReactNode }) => (
    <div role="alert">
      {title}
      {children}
    </div>
  ),
  Spinner: () => null,
  Portal: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));

const NOW = new Date('2026-06-15T12:00:00.000Z');

function session(overrides: Partial<SessionMetadata> & { id: string }): SessionMetadata {
  return {
    title: `Session ${overrides.id}`,
    createdAt: '2026-06-15T10:00:00.000Z',
    updatedAt: '2026-06-15T10:00:00.000Z',
    messageCount: 2,
    ...overrides,
  };
}

describe('groupSessions', () => {
  it('groups by age, hoists pinned, and hides archived', () => {
    const pinnedSession = session({ id: 'p', pinned: true, updatedAt: '2026-06-01T10:00:00.000Z' });
    const recent = session({ id: 'r', updatedAt: '2026-06-15T09:00:00.000Z' });
    const old = session({ id: 'o', updatedAt: '2026-05-01T09:00:00.000Z' });
    const archivedSession = session({ id: 'a', archived: true, updatedAt: '2026-06-15T09:30:00.000Z' });

    const groups = groupSessions([pinnedSession, recent, old, archivedSession], NOW);

    expect(groups.map((g) => g.id)).toEqual(['pinned', 'today', 'older']);
    expect(groups.flatMap((g) => g.sessions).some((s) => s.archived)).toBe(false);
  });

  it('puts the previous seven days under their own group', () => {
    const groups = groupSessions(
      [
        session({ id: 't', updatedAt: '2026-06-15T09:00:00.000Z' }),
        session({ id: 'w', updatedAt: '2026-06-11T09:00:00.000Z' }),
        session({ id: 'o', updatedAt: '2026-05-01T09:00:00.000Z' }),
      ],
      NOW
    );

    expect(groups.map((g) => [g.id, g.sessions.map((s) => s.id)])).toEqual([
      ['today', ['t']],
      ['week', ['w']],
      ['older', ['o']],
    ]);
  });
});

function buildManager(initial: SessionMetadata[]) {
  const manager = {
    currentSessionId: null,
    sessions: initial,
    setCurrentSessionIdDirect: jest.fn(),
    createNewSession: jest.fn(),
    loadSession: jest.fn().mockResolvedValue(undefined),
    deleteSession: jest.fn().mockResolvedValue(undefined),
    deleteAllSessions: jest.fn().mockResolvedValue(undefined),
    refreshSessions: jest.fn().mockResolvedValue(initial),
    pinSession: jest.fn().mockResolvedValue(undefined),
    renameSession: jest.fn().mockResolvedValue(undefined),
    archiveSession: jest.fn().mockResolvedValue(undefined),
  };
  return manager as unknown as UseSessionManagerReturn & typeof manager;
}

function Harness({ initial }: { initial: SessionMetadata[] }) {
  const [sessions, setSessions] = React.useState(initial);
  const manager = buildManager(sessions);
  manager.sessions = sessions;
  manager.refreshSessions = jest.fn(async () => sessions);
  manager.pinSession = jest.fn(async (id: string, pinned: boolean) => {
    setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, pinned } : s)));
  });
  manager.renameSession = jest.fn(async (id: string, title: string) => {
    setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, title } : s)));
  });
  manager.archiveSession = jest.fn(async (id: string, archived: boolean) => {
    setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, archived } : s)));
  });
  return <SessionSidebar sessionManager={manager} currentSessionId={null} isOpen onClose={() => {}} docked />;
}

describe('SessionSidebar row actions', () => {
  it('pins a session and moves it under the Pinned group', async () => {
    render(<Harness initial={[session({ id: 's1', title: 'First', updatedAt: '2026-06-15T09:00:00.000Z' })]} />);

    fireEvent.click(await screen.findByTestId('session-menu-button'));
    fireEvent.click(screen.getByTestId('session-pin-action'));

    const pinnedGroup = await screen.findByTestId('session-group-pinned');
    expect(within(pinnedGroup).getByText('First')).toBeInTheDocument();
  });

  it('renames a session on Enter and cancels on Escape', async () => {
    render(<Harness initial={[session({ id: 's1', title: 'First' })]} />);

    fireEvent.click(await screen.findByTestId('session-menu-button'));
    fireEvent.click(screen.getByTestId('session-rename-action'));
    const input = screen.getByTestId('session-rename-input');
    fireEvent.change(input, { target: { value: 'Renamed' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(await screen.findByText('Renamed')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('session-menu-button'));
    fireEvent.click(screen.getByTestId('session-rename-action'));
    const again = screen.getByTestId('session-rename-input');
    fireEvent.change(again, { target: { value: 'Discarded' } });
    fireEvent.keyDown(again, { key: 'Escape' });

    expect(screen.queryByText('Discarded')).not.toBeInTheDocument();
    expect(screen.getByText('Renamed')).toBeInTheDocument();
  });

  it('archives a session out of the default view and restores it from the footer switch', async () => {
    render(<Harness initial={[session({ id: 's1', title: 'First' })]} />);

    fireEvent.click(await screen.findByTestId('session-menu-button'));
    fireEvent.click(screen.getByTestId('session-archive-action'));

    expect(screen.queryByText('First')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('session-show-archived'));

    expect(screen.getByText('First')).toBeInTheDocument();
    expect(screen.getByTestId('session-unarchive-action')).toBeInTheDocument();
  });
});

describe('SessionSidebar utilities', () => {
  describe('date formatting helper', () => {
    const formatDate = (date: Date) => {
      const now = new Date();
      const diff = now.getTime() - date.getTime();
      const days = Math.floor(diff / (1000 * 60 * 60 * 24));

      if (days === 0) {
        return 'Today';
      } else if (days === 1) {
        return 'Yesterday';
      } else if (days < 7) {
        return `${days} days ago`;
      } else {
        return date.toLocaleDateString();
      }
    };

    it('should return "Today" for dates from today', () => {
      expect(formatDate(new Date())).toBe('Today');
    });

    it('should return "Yesterday" for dates from yesterday', () => {
      const yesterday = new Date(Date.now() - 86400000);
      expect(formatDate(yesterday)).toBe('Yesterday');
    });

    it('should return "X days ago" for recent dates', () => {
      const threeDaysAgo = new Date(Date.now() - 3 * 86400000);
      expect(formatDate(threeDaysAgo)).toBe('3 days ago');
    });

    it('should return localized date string for old dates', () => {
      const oldDate = new Date(Date.now() - 30 * 86400000);
      expect(formatDate(oldDate)).toBe(oldDate.toLocaleDateString());
    });
  });

  describe('storage percentage calculation', () => {
    it('should calculate storage percent correctly', () => {
      const used = 1024;
      const total = 5242880;
      const percent = Math.round((used / total) * 100);
      expect(percent).toBe(0); // Very small usage
    });

    it('should calculate 50% storage correctly', () => {
      const used = 2621440;
      const total = 5242880;
      const percent = Math.round((used / total) * 100);
      expect(percent).toBe(50);
    });

    it('should handle full storage', () => {
      const used = 5242880;
      const total = 5242880;
      const percent = Math.round((used / total) * 100);
      expect(percent).toBe(100);
    });
  });

  describe('session sorting', () => {
    it('should sort sessions by date descending', () => {
      const sessions = [
        { id: '1', updatedAt: new Date('2024-01-01') },
        { id: '2', updatedAt: new Date('2024-01-03') },
        { id: '3', updatedAt: new Date('2024-01-02') },
      ];

      const sorted = [...sessions].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());

      expect(sorted[0].id).toBe('2');
      expect(sorted[1].id).toBe('3');
      expect(sorted[2].id).toBe('1');
    });
  });

  describe('session stats formatting', () => {
    const formatTokenCount = (tokens: number): string => {
      if (tokens < 1000) {
        return tokens.toString();
      }
      if (tokens < 10000) {
        return `${(tokens / 1000).toFixed(1)}k`;
      }
      if (tokens < 1000000) {
        const rounded = Math.round(tokens / 1000);
        return rounded >= 1000 ? `${(tokens / 1000000).toFixed(1)}M` : `${rounded}k`;
      }
      return `${(tokens / 1000000).toFixed(1)}M`;
    };

    const formatStats = (stats: { totalTokens: number; runCount: number; toolCallCount: number }): string =>
      `${formatTokenCount(stats.totalTokens)} tokens · ${stats.runCount} ${stats.runCount === 1 ? 'turn' : 'turns'} · ` +
      `${stats.toolCallCount} tool ${stats.toolCallCount === 1 ? 'call' : 'calls'}`;

    it('should pluralize turns and tool calls', () => {
      expect(formatStats({ totalTokens: 1234, runCount: 3, toolCallCount: 5 })).toBe('1.2k tokens · 3 turns · 5 tool calls');
    });

    it('should use singular turn and tool call for a count of one', () => {
      expect(formatStats({ totalTokens: 500, runCount: 1, toolCallCount: 1 })).toBe('500 tokens · 1 turn · 1 tool call');
    });

    it('should abbreviate large token counts with a "k" suffix', () => {
      expect(formatStats({ totalTokens: 47015, runCount: 1, toolCallCount: 3 })).toBe('47k tokens · 1 turn · 3 tool calls');
    });

    it('should abbreviate token counts in the millions with an "M" suffix', () => {
      expect(formatStats({ totalTokens: 1000000, runCount: 10, toolCallCount: 20 })).toBe('1.0M tokens · 10 turns · 20 tool calls');
    });

    it('should promote to the "M" suffix when rounding would otherwise reach "1000k"', () => {
      expect(formatStats({ totalTokens: 999600, runCount: 2, toolCallCount: 4 })).toBe('1.0M tokens · 2 turns · 4 tool calls');
    });
  });

  describe('session title generation', () => {
    const generateTitle = (firstMessage: string, maxLength = 50): string => {
      if (!firstMessage) { return 'New Session'; }
      const truncated = firstMessage.length > maxLength 
        ? firstMessage.slice(0, maxLength) + '...' 
        : firstMessage;
      return truncated;
    };

    it('should return "New Session" for empty message', () => {
      expect(generateTitle('')).toBe('New Session');
    });

    it('should truncate long messages', () => {
      const longMessage = 'A'.repeat(100);
      const title = generateTitle(longMessage);
      expect(title.length).toBe(53); // 50 + '...'
      expect(title.endsWith('...')).toBe(true);
    });

    it('should not truncate short messages', () => {
      const shortMessage = 'Hello world';
      expect(generateTitle(shortMessage)).toBe('Hello world');
    });
  });
});

