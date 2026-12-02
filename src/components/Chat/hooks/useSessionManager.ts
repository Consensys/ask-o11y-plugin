import { useState, useEffect, useCallback, useRef } from 'react';
import { ChatMessage } from '../types';
import {
  listSessions,
  getSession,
  deleteSession as deleteBackendSession,
  deleteAllSessions as deleteAllBackendSessions,
  setCurrentSessionId,
  updateSession,
  type SessionMetadata,
} from '../../../services/backendSessionClient';

export type { SessionMetadata } from '../../../services/backendSessionClient';

export interface UseSessionManagerReturn {
  currentSessionId: string | null;
  sessions: SessionMetadata[];
  setCurrentSessionIdDirect: (sessionId: string) => void;
  createNewSession: () => void;
  loadSession: (sessionId: string) => Promise<void>;
  deleteSession: (sessionId: string) => Promise<void>;
  deleteAllSessions: () => Promise<void>;
  refreshSessions: () => Promise<SessionMetadata[]>;
  pinSession: (sessionId: string, pinned: boolean) => Promise<void>;
  renameSession: (sessionId: string, title: string) => Promise<void>;
  archiveSession: (sessionId: string, archived: boolean) => Promise<void>;
}

export function useSessionManager(
  orgId: string,
  chatHistory: ChatMessage[],
  setChatHistory: React.Dispatch<React.SetStateAction<ChatMessage[]>>,
  sessionIdFromUrl: string | null,
  onSessionIdChange: (sessionId: string | null) => void,
  readOnly?: boolean
): UseSessionManagerReturn {
  const [currentSessionId, setCurrentSessionId_] = useState<string | null>(sessionIdFromUrl);
  const [sessions, setSessions] = useState<SessionMetadata[]>([]);
  const sessionsRef = useRef<SessionMetadata[]>([]);
  sessionsRef.current = sessions;

  const lastInitializedOrgIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (sessionIdFromUrl !== null && sessionIdFromUrl !== currentSessionId) {
      setCurrentSessionId_(sessionIdFromUrl);
    }
  }, [sessionIdFromUrl, currentSessionId]);

  const refreshSessions = useCallback(async (): Promise<SessionMetadata[]> => {
    try {
      const loaded = await listSessions();
      setSessions(loaded);
      return loaded;
    } catch {
      // Best-effort refresh — keep the displayed list and return it so callers
      // (e.g. SessionSidebar) do not treat a failed fetch as an empty session set.
      return sessionsRef.current;
    }
  }, []);

  // On org change: populate the history sidebar. We intentionally do NOT
  // restore the last-active session — opening Ask O11y always starts a fresh
  // chat with past conversations available in the sidebar. URL-driven loading
  // (shared links, alert investigations) is handled separately in useChat.
  useEffect(() => {
    if (lastInitializedOrgIdRef.current === orgId) {
      return;
    }

    lastInitializedOrgIdRef.current = orgId;

    let cancelled = false;

    const initialize = async () => {
      try {
        const loaded = await listSessions();
        if (!cancelled) {
          setSessions(loaded);
        }
      } catch {
        if (!cancelled && lastInitializedOrgIdRef.current === orgId) {
          lastInitializedOrgIdRef.current = null;
        }
      }
    };

    initialize();

    return () => {
      cancelled = true;
    };
  }, [orgId]);

  const createNewSession = useCallback(async () => {
    setChatHistory([]);
    setCurrentSessionId_(null);
    onSessionIdChange(null);
    try {
      await setCurrentSessionId(null);
    } catch {
      // Best-effort: clearing backend current session is not critical
    }
  }, [setChatHistory, onSessionIdChange]);

  const loadSession = useCallback(
    async (sessionId: string) => {
      try {
        const session = await getSession(sessionId);
        setCurrentSessionId_(session.id);
        setChatHistory(session.messages as ChatMessage[]);
        setSessions((prev) => {
          const metadata = {
            id: session.id,
            title: session.title,
            createdAt: session.createdAt,
            updatedAt: session.updatedAt,
            messageCount: session.messageCount,
            activeRunId: session.activeRunId,
            model: session.model,
          };
          return prev.some((s) => s.id === session.id)
            ? prev.map((s) => (s.id === session.id ? { ...s, ...metadata } : s))
            : [metadata, ...prev];
        });
        onSessionIdChange(session.id);
        // Making the session the caller's "current" is best-effort: opening a
        // session you do not own (an Admin opening a workflow session from
        // the config tab) 404s on this pointer update, and that must not
        // wipe the transcript that just loaded.
        await setCurrentSessionId(session.id).catch(() => {});
      } catch (error: unknown) {
        const is404 = error instanceof Error && error.message.includes('404');
        if (is404) {
          setCurrentSessionId_(null);
          setChatHistory([]);
          onSessionIdChange(null);
          // The session no longer exists: drop the stale sidebar entry so the
          // list matches the backend instead of offering a dead link forever.
          setSessions((prev) => prev.filter((s) => s.id !== sessionId));
        }
        // Any other failure keeps the transcript the user is reading intact.
        // Rethrow so the caller can tell the user instead of failing silently.
        throw error;
      }
    },
    [setChatHistory, onSessionIdChange]
  );

  const deleteSessionFn = useCallback(
    async (sessionId: string) => {
      try {
        await deleteBackendSession(sessionId);
        await refreshSessions();

        if (sessionId === currentSessionId) {
          createNewSession();
        }
      } catch {
        // Best-effort delete
      }
    },
    [currentSessionId, createNewSession, refreshSessions]
  );

  const deleteAllSessionsFn = useCallback(async () => {
    try {
      await deleteAllBackendSessions();
      await refreshSessions();
      createNewSession();
    } catch {
      // Best-effort delete all
    }
  }, [createNewSession, refreshSessions]);

  const patchSession = useCallback(
    async (sessionId: string, patch: { pinned?: boolean; archived?: boolean; title?: string }) => {
      await updateSession(sessionId, patch);
      setSessions((prev) => prev.map((s) => (s.id === sessionId ? { ...s, ...patch } : s)));
    },
    []
  );

  const pinSession = useCallback((sessionId: string, pinned: boolean) => patchSession(sessionId, { pinned }), [patchSession]);
  const renameSession = useCallback(
    (sessionId: string, title: string) => patchSession(sessionId, { title }),
    [patchSession]
  );
  const archiveSession = useCallback(
    (sessionId: string, archived: boolean) => patchSession(sessionId, { archived }),
    [patchSession]
  );

  return {
    currentSessionId,
    sessions,
    setCurrentSessionIdDirect: setCurrentSessionId_,
    createNewSession,
    loadSession,
    deleteSession: deleteSessionFn,
    deleteAllSessions: deleteAllSessionsFn,
    refreshSessions,
    pinSession,
    renameSession,
    archiveSession,
  };
}
