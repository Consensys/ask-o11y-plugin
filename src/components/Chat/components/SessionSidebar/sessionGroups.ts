import type { SessionMetadata } from '../../hooks/useSessionManager';

export type SessionGroupId = 'pinned' | 'today' | 'week' | 'older';

export interface SessionGroup {
  id: SessionGroupId;
  label: string;
  sessions: SessionMetadata[];
}

const GROUP_ORDER: SessionGroupId[] = ['pinned', 'today', 'week', 'older'];

const GROUP_LABELS: Record<SessionGroupId, string> = {
  pinned: 'Pinned',
  today: 'Today',
  week: 'Previous 7 days',
  older: 'Older',
};

const DAY_MS = 24 * 60 * 60 * 1000;

function updatedAtMillis(session: SessionMetadata): number {
  return new Date(session.updatedAt).getTime();
}

/**
 * Bucket sessions for the rail. Archived sessions are excluded here; the rail
 * shows them in a separate section behind its "Show archived" switch.
 */
export function groupSessions(sessions: SessionMetadata[], now: Date = new Date()): SessionGroup[] {
  const startOfToday = new Date(now.getTime());
  startOfToday.setHours(0, 0, 0, 0);
  const todayStart = startOfToday.getTime();
  const weekStart = todayStart - 6 * DAY_MS;

  const buckets: Record<SessionGroupId, SessionMetadata[]> = {
    pinned: [],
    today: [],
    week: [],
    older: [],
  };

  for (const session of sessions) {
    if (session.archived) {
      continue;
    }
    if (session.pinned) {
      buckets.pinned.push(session);
      continue;
    }
    const updated = updatedAtMillis(session);
    if (updated >= todayStart) {
      buckets.today.push(session);
    } else if (updated >= weekStart) {
      buckets.week.push(session);
    } else {
      buckets.older.push(session);
    }
  }

  return GROUP_ORDER.filter((id) => buckets[id].length > 0).map((id) => ({
    id,
    label: GROUP_LABELS[id],
    sessions: [...buckets[id]].sort((a, b) => updatedAtMillis(b) - updatedAtMillis(a)),
  }));
}
