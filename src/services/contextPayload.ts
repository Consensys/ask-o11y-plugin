/** Where the workspace was opened from. */
export type WorkspaceContextSource = 'panel' | 'explore' | 'palette';

export interface WorkspaceContext {
  source: WorkspaceContextSource;
  dashboardUid?: string;
  panelId?: number;
  title?: string;
  timeRange?: { from: string; to: string };
  queries?: unknown[];
}

/** Longest accepted payload. Anything larger is not a handoff we produced. */
export const MAX_CONTEXT_LENGTH = 4096;

const SOURCES: WorkspaceContextSource[] = ['panel', 'explore', 'palette'];

function toBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): string {
  const normalised = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalised + '='.repeat((4 - (normalised.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function isValidContext(value: unknown): value is WorkspaceContext {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  if (typeof candidate.source !== 'string' || !SOURCES.includes(candidate.source as WorkspaceContextSource)) {
    return false;
  }
  if (candidate.panelId !== undefined && typeof candidate.panelId !== 'number') {
    return false;
  }
  if (candidate.dashboardUid !== undefined && typeof candidate.dashboardUid !== 'string') {
    return false;
  }
  if (candidate.title !== undefined && typeof candidate.title !== 'string') {
    return false;
  }
  if (candidate.timeRange !== undefined) {
    const range = candidate.timeRange as Record<string, unknown> | null;
    if (!range || typeof range.from !== 'string' || typeof range.to !== 'string') {
      return false;
    }
  }
  if (candidate.queries !== undefined && !Array.isArray(candidate.queries)) {
    return false;
  }
  return true;
}

/** Encodes the handoff payload as base64url JSON, safe in a query string. */
export function encodeContext(context: WorkspaceContext): string {
  return toBase64Url(JSON.stringify(context));
}

/** Decodes a handoff payload. A malformed or oversized value returns null. */
export function decodeContext(raw: string | null): WorkspaceContext | null {
  if (!raw || raw.length > MAX_CONTEXT_LENGTH) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(fromBase64Url(raw));
    return isValidContext(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Human-readable chips for the attached context. */
export function contextSummary(context: WorkspaceContext): string[] {
  const chips: string[] = [];

  if (context.title) {
    chips.push(context.title);
  } else if (context.dashboardUid) {
    chips.push(`Dashboard ${context.dashboardUid}`);
  }

  if (context.panelId !== undefined) {
    chips.push(`Panel ${context.panelId}`);
  }

  if (context.timeRange) {
    chips.push(`${context.timeRange.from} → ${context.timeRange.to}`);
  }

  if (context.queries && context.queries.length > 0) {
    chips.push(`${context.queries.length} ${context.queries.length === 1 ? 'query' : 'queries'}`);
  }

  if (context.source === 'palette') {
    chips.push('Command palette');
  } else if (context.source === 'explore' && chips.length === 0) {
    chips.push('Explore');
  }

  return chips;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function stringField(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * Grafana passes a `TimeRange` whose `from`/`to` are DateTime objects and whose
 * relative values live on `raw`. Prefer the raw form so the payload stays small
 * and readable ("now-6h", not an absolute instant).
 */
export function timeRangeFrom(value: unknown): { from: string; to: string } | undefined {
  const range = asRecord(value);
  const raw = asRecord(range.raw);
  const from = stringField(raw.from) ?? stringField(range.from);
  const to = stringField(raw.to) ?? stringField(range.to);
  return from && to ? { from, to } : undefined;
}

/** The payload for the dashboard panel menu extension point. */
export function panelContextFrom(context: unknown): WorkspaceContext {
  const raw = asRecord(context);
  const dashboard = asRecord(raw.dashboard);

  return {
    source: 'panel',
    dashboardUid: stringField(dashboard.uid),
    panelId: typeof raw.id === 'number' ? raw.id : undefined,
    title: stringField(raw.title),
    timeRange: timeRangeFrom(raw.timeRange),
    queries: Array.isArray(raw.targets) ? raw.targets : undefined,
  };
}

/** The payload for the Explore toolbar extension point. */
export function exploreContextFrom(context: unknown): WorkspaceContext {
  const raw = asRecord(context);
  return {
    source: 'explore',
    timeRange: timeRangeFrom(raw.range),
    queries: Array.isArray(raw.queries) ? raw.queries : undefined,
  };
}
