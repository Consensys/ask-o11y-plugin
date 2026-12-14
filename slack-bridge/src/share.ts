/**
 * Share one thread's conversation as a Grafana link.
 *
 * The plugin's share endpoint takes the whole session object and freezes it,
 * so a share is a snapshot: later questions stay out of it. The session is
 * read first, then posted back unchanged.
 */
import { GrafanaError, kindForStatus, readJsonBounded, redact, type FetchLike } from './grafana.ts';

export type ShareDeps = {
  /** Base URL for the API calls. Always the address this process can reach. */
  baseUrl: string;
  /**
   * Base URL a reader's browser can reach, used only to build the link.
   * Absent means the same origin as `baseUrl`.
   */
  publicUrl?: string;
  token: string;
  pluginId: string;
  fetch?: FetchLike;
};

/** The GET response, passed back verbatim as `sessionData`. */
export type SessionData = Record<string, unknown>;

export type ShareResult = {
  shareId: string;
  /** Absolute: `baseUrl` plus the relative `shareUrl` the server returns. */
  url: string;
  expiresAt?: string;
};

export type ShareOptions = {
  /** Default: the plugin default. Never sent when absent. */
  expiresInHours?: number;
};

/** Every phrase that asks for a link, and nothing else. */
export const SHARE_COMMANDS: readonly string[] = [
  'link',
  'share',
  'share link',
  'permalink',
  'link this conversation',
];

/** A natural request is short: nine words is already a sentence, not a command. */
const NATURAL_LINK_WORDS = 8;

/**
 * True only when the whole message is a share request.
 *
 * A real question that happens to contain "share" or "link" ("share the
 * dashboard with the team", "link these two alerts") is a question, so the
 * match is on the full normalised text, never on a substring. A short
 * natural request ("can you share a link", "give me the link") asks for the
 * same thing, so it counts when every word can only mean the link.
 */
export function isShareCommand(text: string): boolean {
  const normalized = text.replace(/\s+/g, ' ').trim().toLowerCase();
  if (SHARE_COMMANDS.includes(normalized)) {
    return true;
  }
  if (normalized === '' || normalized.includes('?')) {
    return false;
  }
  const words = normalized.split(' ');
  if (words.length > NATURAL_LINK_WORDS) {
    return false;
  }
  if (normalized.includes('share link') || normalized.includes('shared link')) {
    return true;
  }
  // "permalink please" asks for it; "permalink to the panel" names a thing.
  if (words[0] === 'permalink') {
    return words.length <= 2;
  }
  return words[words.length - 1] === 'link' || words[words.length - 1] === 'permalink';
}

function resourcePath(deps: ShareDeps, suffix: string): string {
  return `${deps.baseUrl}/api/plugins/${encodeURIComponent(deps.pluginId)}/resources${suffix}`;
}

function headers(deps: ShareDeps): Record<string, string> {
  return {
    Authorization: `Bearer ${deps.token}`,
    Accept: 'application/json',
  };
}

function networkError(error: unknown, deps: ShareDeps, prefix: string): GrafanaError {
  const detail = error instanceof Error ? error.message : String(error);
  return new GrafanaError('network', `${prefix}: ${redact(detail, [deps.token])}`);
}

/** Read one session. Only 200 is a share source. */
export async function fetchSession(deps: ShareDeps, sessionId: string): Promise<SessionData> {
  const fetchFn: FetchLike = deps.fetch ?? globalThis.fetch;
  let res: Response;
  try {
    res = await fetchFn(resourcePath(deps, `/api/sessions/${encodeURIComponent(sessionId)}`), {
      method: 'GET',
      headers: headers(deps),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    throw networkError(error, deps, 'read session failed');
  }

  if (res.status !== 200) {
    throw new GrafanaError(
      kindForStatus(res.status),
      `read session failed: HTTP ${String(res.status)}`,
      res.status
    );
  }

  let parsed: unknown;
  try {
    parsed = await readJsonBounded(res, 'session');
  } catch (error) {
    if (error instanceof GrafanaError) {
      throw error;
    }
    throw networkError(error, deps, 'read session returned no JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new GrafanaError('server', 'read session returned an unexpected body');
  }
  return parsed as SessionData;
}

/**
 * Freeze the session and return its link.
 *
 * The server rejects a `sessionData.id` that differs from `sessionId`, so the
 * object is posted exactly as read.
 */
export async function shareSession(
  deps: ShareDeps,
  sessionId: string,
  opts: ShareOptions = {}
): Promise<ShareResult> {
  const sessionData = await fetchSession(deps, sessionId);
  const fetchFn: FetchLike = deps.fetch ?? globalThis.fetch;

  const payload: Record<string, unknown> = { sessionId, sessionData };
  if (opts.expiresInHours !== undefined) {
    payload.expiresInHours = opts.expiresInHours;
  }

  let res: Response;
  try {
    res = await fetchFn(resourcePath(deps, '/api/sessions/share'), {
      method: 'POST',
      headers: { ...headers(deps), 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    throw networkError(error, deps, 'create share failed');
  }

  if (res.status !== 200) {
    throw new GrafanaError(
      kindForStatus(res.status),
      `create share failed: HTTP ${String(res.status)}`,
      res.status
    );
  }

  let parsed: unknown;
  try {
    parsed = await readJsonBounded(res, 'share');
  } catch (error) {
    if (error instanceof GrafanaError) {
      throw error;
    }
    throw networkError(error, deps, 'create share returned no JSON');
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new GrafanaError('bad_request', 'create share returned an unexpected body');
  }

  const body = parsed as { shareId?: unknown; shareUrl?: unknown; expiresAt?: unknown };
  if (typeof body.shareId !== 'string' || body.shareId === '') {
    throw new GrafanaError('bad_request', 'create share returned no shareId');
  }
  if (typeof body.shareUrl !== 'string' || body.shareUrl === '') {
    throw new GrafanaError('bad_request', 'create share returned no shareUrl');
  }

  const raw = `${deps.publicUrl ?? deps.baseUrl}${body.shareUrl}`;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new GrafanaError('bad_request', 'create share returned a link that is not absolute');
  }
  // The server's path must stay on the share host: `baseUrl + "@evil.com/"`
  // would otherwise parse as a userinfo prefix and point at another origin.
  // The check is against the public origin, because that is the origin the
  // reader will open, and the share route is served there.
  if (url.origin !== new URL(deps.publicUrl ?? deps.baseUrl).origin) {
    throw new GrafanaError('bad_request', 'create share returned a link on another host');
  }

  const result: ShareResult = { shareId: body.shareId, url: url.href };
  if (typeof body.expiresAt === 'string' && body.expiresAt !== '') {
    result.expiresAt = body.expiresAt;
  }
  return result;
}
