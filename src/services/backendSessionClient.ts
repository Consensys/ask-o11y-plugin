import { config } from '@grafana/runtime';
import type { ChatMessage } from '../components/Chat/types';
import { pluginUrl } from '../utils/subpath';

const SESSIONS_URL = pluginUrl('/api/sessions');
const GRAPHITI_URL = pluginUrl('/api/graphiti');

function orgHeaders(): Record<string, string> {
  const orgId = String(config.bootData.user.orgId || '1');
  return { 'X-Grafana-Org-Id': orgId };
}

export interface SessionMetadata {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  activeRunId?: string;
  model?: 'base' | 'large';
  pinned?: boolean;
  archived?: boolean;
}

export interface BackendChatSession extends SessionMetadata {
  messages: ChatMessage[];
  summary?: string;
}

export interface SessionUpdate {
  messages?: ChatMessage[];
  title?: string;
  summary?: string;
  pinned?: boolean;
  archived?: boolean;
}

export interface SessionStats {
  sessionId: string;
  runCount: number;
  totalIterations: number;
  toolCallCount: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  createdAt: string;
  updatedAt: string;
}

export async function createSession(
  title?: string,
  messages?: ChatMessage[]
): Promise<BackendChatSession> {
  const resp = await fetch(SESSIONS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...orgHeaders() },
    body: JSON.stringify({ title: title || '', messages: messages || [] }),
  });
  if (!resp.ok) {
    throw new Error(`Failed to create session (${resp.status})`);
  }
  return resp.json();
}

export async function listSessions(): Promise<SessionMetadata[]> {
  const resp = await fetch(SESSIONS_URL, {
    headers: orgHeaders(),
  });
  if (!resp.ok) {
    throw new Error(`Failed to list sessions (${resp.status})`);
  }
  return resp.json();
}

export async function getSession(sessionId: string): Promise<BackendChatSession> {
  const resp = await fetch(`${SESSIONS_URL}/${sessionId}`, {
    headers: orgHeaders(),
  });
  if (!resp.ok) {
    throw new Error(`Failed to get session (${resp.status})`);
  }
  return resp.json();
}

export async function getSessionStats(sessionId: string): Promise<SessionStats> {
  const resp = await fetch(`${SESSIONS_URL}/${sessionId}/stats`, {
    headers: orgHeaders(),
  });
  if (!resp.ok) {
    throw new Error(`Failed to get session stats (${resp.status})`);
  }
  return resp.json();
}

export async function updateSession(sessionId: string, update: SessionUpdate): Promise<void> {
  const resp = await fetch(`${SESSIONS_URL}/${sessionId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...orgHeaders() },
    body: JSON.stringify(update),
  });
  if (!resp.ok) {
    throw new Error(`Failed to update session (${resp.status})`);
  }
}

export async function deleteSession(sessionId: string): Promise<void> {
  const resp = await fetch(`${SESSIONS_URL}/${sessionId}`, {
    method: 'DELETE',
    headers: orgHeaders(),
  });
  if (!resp.ok) {
    throw new Error(`Failed to delete session (${resp.status})`);
  }
}

export async function deleteAllSessions(): Promise<void> {
  const resp = await fetch(SESSIONS_URL, {
    method: 'DELETE',
    headers: orgHeaders(),
  });
  if (!resp.ok) {
    throw new Error(`Failed to delete all sessions (${resp.status})`);
  }
}

export async function getCurrentSessionId(): Promise<string | null> {
  const resp = await fetch(`${SESSIONS_URL}/current`, {
    headers: orgHeaders(),
  });
  if (!resp.ok) {
    throw new Error(`Failed to get current session (${resp.status})`);
  }
  const data = await resp.json();
  return data.sessionId || null;
}

export async function setCurrentSessionId(sessionId: string | null): Promise<void> {
  const resp = await fetch(`${SESSIONS_URL}/current`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...orgHeaders() },
    body: JSON.stringify({ sessionId: sessionId || '' }),
  });
  if (!resp.ok) {
    throw new Error(`Failed to set current session (${resp.status})`);
  }
}

export async function ingestSession(messages: ChatMessage[]): Promise<{ ingested: number }> {
  const resp = await fetch(`${GRAPHITI_URL}/ingest-session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...orgHeaders() },
    body: JSON.stringify({
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
    }),
  });
  if (!resp.ok) {
    throw new Error(resp.status === 503 ? 'Knowledge graph not available' : 'Failed to save to memory');
  }
  return resp.json();
}
