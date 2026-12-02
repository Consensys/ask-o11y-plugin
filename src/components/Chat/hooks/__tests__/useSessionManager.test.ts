import { renderHook, act, waitFor } from '@testing-library/react';
import { useSessionManager } from '../useSessionManager';
import {
  listSessions,
  getSession,
  setCurrentSessionId,
  updateSession,
  type BackendChatSession,
  type SessionMetadata,
} from '../../../../services/backendSessionClient';

jest.mock('../../../../services/backendSessionClient', () => ({
  listSessions: jest.fn(),
  getSession: jest.fn(),
  deleteSession: jest.fn(),
  deleteAllSessions: jest.fn(),
  setCurrentSessionId: jest.fn(),
  updateSession: jest.fn(),
}));

const listSessionsMock = listSessions as jest.MockedFunction<typeof listSessions>;
const getSessionMock = getSession as jest.MockedFunction<typeof getSession>;
const setCurrentSessionIdMock = setCurrentSessionId as jest.MockedFunction<typeof setCurrentSessionId>;
const updateSessionMock = updateSession as jest.MockedFunction<typeof updateSession>;

function metadata(id: string): SessionMetadata {
  return {
    id,
    title: `Session ${id}`,
    createdAt: '2026-11-25T10:00:00Z',
    updatedAt: '2026-11-25T10:00:00Z',
    messageCount: 0,
  };
}

function session(id: string): BackendChatSession {
  return { ...metadata(id), messages: [] };
}

function setup(sessionIdFromUrl: string | null = null) {
  const setChatHistory = jest.fn();
  const onSessionIdChange = jest.fn();
  const hook = renderHook(() =>
    useSessionManager('1', [], setChatHistory, sessionIdFromUrl, onSessionIdChange)
  );
  return { ...hook, setChatHistory, onSessionIdChange };
}

describe('useSessionManager.loadSession', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    listSessionsMock.mockResolvedValue([]);
    setCurrentSessionIdMock.mockResolvedValue();
  });

  it('loads a session, adds its metadata and reports the id', async () => {
    getSessionMock.mockResolvedValue(session('s1'));
    const { result, setChatHistory, onSessionIdChange } = setup();

    await act(async () => {
      await result.current.loadSession('s1');
    });

    expect(result.current.currentSessionId).toBe('s1');
    expect(result.current.sessions).toHaveLength(1);
    expect(result.current.sessions[0].id).toBe('s1');
    expect(setChatHistory).toHaveBeenCalledWith([]);
    expect(onSessionIdChange).toHaveBeenCalledWith('s1');
  });

  it('rejects on 404, clears the transcript and removes the stale entry', async () => {
    listSessionsMock.mockResolvedValue([metadata('dead')]);
    getSessionMock.mockRejectedValue(new Error('Failed to get session (404)'));
    const { result, setChatHistory, onSessionIdChange } = setup();

    await waitFor(() => expect(result.current.sessions).toHaveLength(1));

    await act(async () => {
      await expect(result.current.loadSession('dead')).rejects.toThrow('404');
    });

    expect(result.current.currentSessionId).toBeNull();
    expect(result.current.sessions).toHaveLength(0);
    expect(setChatHistory).toHaveBeenCalledWith([]);
    expect(onSessionIdChange).toHaveBeenCalledWith(null);
  });

  it('rejects on a network error and keeps the current transcript and list', async () => {
    listSessionsMock.mockResolvedValue([metadata('s1')]);
    getSessionMock.mockRejectedValue(new Error('Failed to get session (500)'));
    const { result, setChatHistory, onSessionIdChange } = setup('s1');

    await waitFor(() => expect(result.current.sessions).toHaveLength(1));

    await act(async () => {
      await expect(result.current.loadSession('s2')).rejects.toThrow('500');
    });

    expect(result.current.currentSessionId).toBe('s1');
    expect(result.current.sessions).toHaveLength(1);
    expect(result.current.sessions[0].id).toBe('s1');
    expect(setChatHistory).not.toHaveBeenCalled();
    expect(onSessionIdChange).not.toHaveBeenCalled();
  });
});


describe('useSessionManager organisation actions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    listSessionsMock.mockResolvedValue([metadata('s1'), metadata('s2')]);
    setCurrentSessionIdMock.mockResolvedValue();
    updateSessionMock.mockResolvedValue();
  });

  it('pins a session without refetching', async () => {
    const { result } = setup();

    await act(async () => {
      await result.current.refreshSessions();
    });
    await act(async () => {
      await result.current.pinSession('s1', true);
    });

    expect(updateSessionMock).toHaveBeenCalledWith('s1', { pinned: true });
    expect(result.current.sessions.find((s) => s.id === 's1')?.pinned).toBe(true);
  });

  it('renames a session in place', async () => {
    const { result } = setup();

    await act(async () => {
      await result.current.refreshSessions();
    });
    await act(async () => {
      await result.current.renameSession('s2', 'New name');
    });

    expect(updateSessionMock).toHaveBeenCalledWith('s2', { title: 'New name' });
    expect(result.current.sessions.find((s) => s.id === 's2')?.title).toBe('New name');
  });

  it('archives a session and rethrows a failure', async () => {
    const { result } = setup();

    await act(async () => {
      await result.current.refreshSessions();
    });
    await act(async () => {
      await result.current.archiveSession('s1', true);
    });
    expect(updateSessionMock).toHaveBeenCalledWith('s1', { archived: true });
    expect(result.current.sessions.find((s) => s.id === 's1')?.archived).toBe(true);

    updateSessionMock.mockRejectedValueOnce(new Error('nope'));
    await expect(result.current.pinSession('s1', false)).rejects.toThrow('nope');
  });
});
