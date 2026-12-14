/**
 * Tests for the share path: the command phrases, the two-call share flow and
 * the fixed Slack lines. All network is a fake fetch.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SlackBridgeConfig } from './config.ts';
import type { FetchLike } from './grafana.ts';
import { GrafanaError } from './grafana.ts';
import {
  AUTH_LINE,
  RATE_LIMIT_LINE,
  SHARE_FAILED_LINE,
  SHARE_NO_SESSION,
  shareAnswer,
  shareFailureLine,
  type BridgeDeps,
  type ChatSurface,
} from './index.ts';
import { SessionStore } from './sessions.ts';
import { fetchSession, isShareCommand, shareSession } from './share.ts';

const CONFIG: SlackBridgeConfig = {
  botToken: 'xoxb-test',
  appToken: 'xapp-test',
  healthPort: 8081,
  logLevel: 'info',
  grafanaUrl: 'https://g.example.com',
  grafanaToken: 'glsa_super_secret',
  pluginId: 'consensys-asko11y-app',
  orgName: '',
  runTimeoutSeconds: 600,
};

const SHARE_DEPS = {
  baseUrl: 'https://g.example.com',
  token: 'glsa_super_secret',
  pluginId: 'consensys-asko11y-app',
};

const SESSION = {
  id: 'sess-1',
  messages: [{ role: 'user', content: 'why is it slow?' }],
  messageCount: 1,
  title: 'why is it slow?',
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:01Z',
};

type Call = { url: string; method: string; body?: string; headers: Record<string, string> };

function recorder(responses: Array<() => Response>): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  let index = 0;
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({
      url,
      method: init.method,
      ...(init.body === undefined ? {} : { body: init.body }),
      headers: init.headers,
    });
    const next = responses[Math.min(index, responses.length - 1)];
    index += 1;
    if (next === undefined) {
      throw new Error('unexpected fetch');
    }
    return next();
  };
  return { fetch: fetchImpl, calls };
}

function jsonResponse(body: unknown, status = 200): () => Response {
  return () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
}

type Post = { channel: string; thread_ts?: string; text: string };

function fakeChat(): { chat: ChatSurface; posts: Post[] } {
  const posts: Post[] = [];
  const chat: ChatSurface = {
    async post(args) {
      posts.push(args);
      return { ts: `ts-${String(posts.length)}` };
    },
    async update() {
      return undefined;
    },
  };
  return { chat, posts };
}

function bridgeDeps(fetchImpl: FetchLike, sessionId?: string): {
  deps: BridgeDeps;
  posts: Post[];
  lines: string[];
} {
  const { chat, posts } = fakeChat();
  const lines: string[] = [];
  const sessions = new SessionStore();
  if (sessionId !== undefined) {
    sessions.set('C1', '1.0', sessionId);
  }
  return {
    deps: {
      config: CONFIG,
      chat,
      sessions,
      logger: {
        error(line: string): void {
          lines.push(line);
        },
      },
      fetch: fetchImpl,
    },
    posts,
    lines,
  };
}

test('the five share phrases are commands', () => {
  for (const phrase of ['link', 'share', 'share link', 'permalink', 'link this conversation']) {
    assert.equal(isShareCommand(phrase), true, phrase);
  }
});

test('a share phrase is matched case-insensitively and with any spacing', () => {
  assert.equal(isShareCommand('  LINK  '), true);
  assert.equal(isShareCommand('Share   Link'), true);
  assert.equal(isShareCommand('link\nthis conversation'), true);
});

test('a question that merely contains share or link is not a command', () => {
  const nearMisses = [
    'share the dashboard',
    'share the dashboard with the team',
    'link this to the alert',
    'link these two alerts',
    'can you share it',
    '',
    'links',
    'permalink to the panel',
  ];
  for (const text of nearMisses) {
    assert.equal(isShareCommand(text), false, text);
  }
});

test('fetchSession reads the session route and returns the body', async () => {
  const { fetch: fetchImpl, calls } = recorder([jsonResponse(SESSION)]);
  const session = await fetchSession({ ...SHARE_DEPS, fetch: fetchImpl }, 'sess-1');

  assert.deepEqual(session, SESSION);
  assert.equal(calls.length, 1);
  assert.equal(
    calls[0]?.url,
    'https://g.example.com/api/plugins/consensys-asko11y-app/resources/api/sessions/sess-1'
  );
  assert.equal(calls[0]?.method, 'GET');
  assert.equal(calls[0]?.headers.Accept, 'application/json');
  assert.equal(calls[0]?.headers.Authorization, 'Bearer glsa_super_secret');
});

test('shareSession reads the session, then posts it back unchanged', async () => {
  const { fetch: fetchImpl, calls } = recorder([
    jsonResponse(SESSION),
    jsonResponse({ shareId: 'sh-1', shareUrl: '/a/consensys-asko11y-app/shared/sh-1?orgId=1' }),
  ]);

  const share = await shareSession({ ...SHARE_DEPS, fetch: fetchImpl }, 'sess-1', {
    expiresInHours: 24,
  });

  assert.equal(calls.length, 2);
  assert.equal(calls[0]?.method, 'GET');
  assert.equal(calls[1]?.method, 'POST');
  assert.equal(
    calls[1]?.url,
    'https://g.example.com/api/plugins/consensys-asko11y-app/resources/api/sessions/share'
  );
  assert.deepEqual(JSON.parse(calls[1]?.body ?? ''), {
    sessionId: 'sess-1',
    sessionData: SESSION,
    expiresInHours: 24,
  });
  assert.deepEqual(share, {
    shareId: 'sh-1',
    url: 'https://g.example.com/a/consensys-asko11y-app/shared/sh-1?orgId=1',
  });
});

test('shareSession leaves expiresInHours out when the caller does not set it', async () => {
  const { fetch: fetchImpl, calls } = recorder([
    jsonResponse(SESSION),
    jsonResponse({ shareId: 'sh-1', shareUrl: '/a/x/shared/sh-1?orgId=1', expiresAt: '2027-01-01T00:00:00Z' }),
  ]);

  const share = await shareSession({ ...SHARE_DEPS, fetch: fetchImpl }, 'sess-1');

  const body = JSON.parse(calls[1]?.body ?? '') as Record<string, unknown>;
  assert.equal('expiresInHours' in body, false);
  assert.equal(share.expiresAt, '2027-01-01T00:00:00Z');
});

test('a failed session read never reaches the share call', async () => {
  const { fetch: fetchImpl, calls } = recorder([jsonResponse({ message: 'nope' }, 401)]);
  await assert.rejects(
    shareSession({ ...SHARE_DEPS, fetch: fetchImpl }, 'sess-1'),
    (e: unknown) => e instanceof GrafanaError && e.kind === 'auth'
  );
  assert.equal(calls.length, 1);
});

for (const [status, kind] of [
  [401, 'auth'],
  [429, 'rate_limit'],
  [500, 'server'],
] as const) {
  test(`shareSession maps HTTP ${String(status)} to ${kind}`, async () => {
    const { fetch: fetchImpl } = recorder([
      jsonResponse(SESSION),
      jsonResponse({ message: 'no' }, status),
    ]);
    await assert.rejects(
      shareSession({ ...SHARE_DEPS, fetch: fetchImpl }, 'sess-1'),
      (e: unknown) => e instanceof GrafanaError && e.kind === kind && e.status === status
    );
  });
}

test('a share response without shareUrl is a bad_request', async () => {
  const { fetch: fetchImpl } = recorder([
    jsonResponse(SESSION),
    jsonResponse({ shareId: 'sh-1' }),
  ]);
  await assert.rejects(
    shareSession({ ...SHARE_DEPS, fetch: fetchImpl }, 'sess-1'),
    (e: unknown) => e instanceof GrafanaError && e.kind === 'bad_request'
  );
});

test('a share response without shareId is a bad_request', async () => {
  const { fetch: fetchImpl } = recorder([
    jsonResponse(SESSION),
    jsonResponse({ shareUrl: '/a/x/shared/sh-1' }),
  ]);
  await assert.rejects(
    shareSession({ ...SHARE_DEPS, fetch: fetchImpl }, 'sess-1'),
    (e: unknown) => e instanceof GrafanaError && e.kind === 'bad_request'
  );
});

test('a non-string shareUrl is a bad_request', async () => {
  const { fetch: fetchImpl } = recorder([
    jsonResponse(SESSION),
    jsonResponse({ shareId: 'sh-1', shareUrl: 42 }),
  ]);
  await assert.rejects(
    shareSession({ ...SHARE_DEPS, fetch: fetchImpl }, 'sess-1'),
    (e: unknown) => e instanceof GrafanaError && e.kind === 'bad_request'
  );
});

test('a share link that is not absolute is a bad_request', async () => {
  const { fetch: fetchImpl } = recorder([
    jsonResponse(SESSION),
    jsonResponse({ shareId: 'sh-1', shareUrl: '/a/x/shared/sh-1' }),
  ]);
  await assert.rejects(
    shareSession({ baseUrl: 'g.example.com', token: 't', pluginId: 'p', fetch: fetchImpl }, 'sess-1'),
    (e: unknown) => e instanceof GrafanaError && e.kind === 'bad_request'
  );
});

test('shareAnswer says there is nothing to share when the thread has no session', async () => {
  const { fetch: fetchImpl, calls } = recorder([jsonResponse(SESSION)]);
  const { deps, posts } = bridgeDeps(fetchImpl);

  await shareAnswer(deps, { channel: 'C1', rootTs: '1.0' });

  assert.equal(calls.length, 0);
  assert.deepEqual(posts, [{ channel: 'C1', thread_ts: '1.0', text: SHARE_NO_SESSION }]);
});

test('shareAnswer posts the link and the snapshot caveat', async () => {
  const { fetch: fetchImpl, calls } = recorder([
    jsonResponse(SESSION),
    jsonResponse({ shareId: 'sh-1', shareUrl: '/a/consensys-asko11y-app/shared/sh-1?orgId=1' }),
  ]);
  const { deps, posts, lines } = bridgeDeps(fetchImpl, 'sess-1');

  await shareAnswer(deps, { channel: 'C1', rootTs: '1.0' });

  assert.equal(calls.length, 2);
  assert.deepEqual(posts, [
    {
      channel: 'C1',
      thread_ts: '1.0',
      text:
        'Here is a snapshot of this conversation: ' +
        '<https://g.example.com/a/consensys-asko11y-app/shared/sh-1?orgId=1|Open it in Grafana>\n' +
        '_It is a snapshot — later questions do not appear in it._',
    },
  ]);
  assert.deepEqual(lines, []);
});

/** Deps with a config override, for the public-URL cases. */
function bridgeDepsWithConfig(
  fetchImpl: FetchLike,
  config: SlackBridgeConfig,
  sessionId: string
): { deps: BridgeDeps; posts: Post[] } {
  const { chat, posts } = fakeChat();
  const sessions = new SessionStore();
  sessions.set('C1', '1.0', sessionId);
  return {
    deps: { config, chat, sessions, logger: { error(): void {} }, fetch: fetchImpl },
    posts,
  };
}

const SHARE_BODY = { shareId: 'sh-1', shareUrl: '/a/consensys-asko11y-app/shared/sh-1?orgId=1' };

test('GRAFANA_PUBLIC_URL builds the link; the API calls keep GRAFANA_URL', async () => {
  const { fetch: fetchImpl, calls } = recorder([jsonResponse(SESSION), jsonResponse(SHARE_BODY)]);
  const { deps, posts } = bridgeDepsWithConfig(
    fetchImpl,
    { ...CONFIG, grafanaUrl: 'http://grafana:3000', grafanaPublicUrl: 'https://grafana.example.com' },
    'sess-1'
  );

  await shareAnswer(deps, { channel: 'C1', rootTs: '1.0' });

  assert.equal(
    calls[0]?.url,
    'http://grafana:3000/api/plugins/consensys-asko11y-app/resources/api/sessions/sess-1'
  );
  assert.equal(
    calls[1]?.url,
    'http://grafana:3000/api/plugins/consensys-asko11y-app/resources/api/sessions/share'
  );
  assert.equal(
    posts[0]?.text,
    'Here is a snapshot of this conversation: ' +
      '<https://grafana.example.com/a/consensys-asko11y-app/shared/sh-1?orgId=1|Open it in Grafana>\n' +
      '_It is a snapshot — later questions do not appear in it._'
  );
});

test('without GRAFANA_PUBLIC_URL the share link uses GRAFANA_URL', async () => {
  const { fetch: fetchImpl, calls } = recorder([jsonResponse(SESSION), jsonResponse(SHARE_BODY)]);
  const { deps, posts } = bridgeDepsWithConfig(
    fetchImpl,
    { ...CONFIG, grafanaUrl: 'https://g.example.com' },
    'sess-1'
  );

  await shareAnswer(deps, { channel: 'C1', rootTs: '1.0' });

  assert.equal(calls.length, 2);
  assert.ok(
    (posts[0]?.text ?? '').includes('<https://g.example.com/a/consensys-asko11y-app/shared/sh-1?orgId=1|'),
    posts[0]?.text
  );
});

test('shareAnswer maps 401 to the auth line and logs no body', async () => {
  const { fetch: fetchImpl } = recorder([jsonResponse({ message: 'invalid token glsa_super_secret' }, 401)]);
  const { deps, posts, lines } = bridgeDeps(fetchImpl, 'sess-1');

  await shareAnswer(deps, { channel: 'C1', rootTs: '1.0' });

  assert.deepEqual(posts, [{ channel: 'C1', thread_ts: '1.0', text: AUTH_LINE }]);
  assert.deepEqual(lines, ['[share] kind=auth status=401']);
});

test('shareAnswer maps 429 to the rate limit line', async () => {
  const { fetch: fetchImpl } = recorder([jsonResponse({}, 429)]);
  const { deps, posts } = bridgeDeps(fetchImpl, 'sess-1');

  await shareAnswer(deps, { channel: 'C1', rootTs: '1.0' });

  assert.deepEqual(posts, [{ channel: 'C1', thread_ts: '1.0', text: RATE_LIMIT_LINE }]);
});

test('shareAnswer maps a server fault to the generic share line', async () => {
  const { fetch: fetchImpl } = recorder([
    jsonResponse(SESSION),
    jsonResponse({ message: 'boom' }, 500),
  ]);
  const { deps, posts } = bridgeDeps(fetchImpl, 'sess-1');

  await shareAnswer(deps, { channel: 'C1', rootTs: '1.0' });

  assert.deepEqual(posts, [{ channel: 'C1', thread_ts: '1.0', text: SHARE_FAILED_LINE }]);
});

test('shareAnswer never rejects when Slack rejects the post', async () => {
  const { fetch: fetchImpl } = recorder([
    jsonResponse(SESSION),
    jsonResponse({ shareId: 'sh-1', shareUrl: '/a/x/shared/sh-1?orgId=1' }),
  ]);
  const { deps } = bridgeDeps(fetchImpl, 'sess-1');
  deps.chat.post = async () => {
    throw new Error('slack down');
  };

  await shareAnswer(deps, { channel: 'C1', rootTs: '1.0' });
});

test('shareFailureLine gives auth and rate limit their own words', () => {
  assert.equal(shareFailureLine(new GrafanaError('auth', 'x', 401)), AUTH_LINE);
  assert.equal(shareFailureLine(new GrafanaError('rate_limit', 'x', 429)), RATE_LIMIT_LINE);
  assert.equal(shareFailureLine(new GrafanaError('server', 'x', 500)), SHARE_FAILED_LINE);
  assert.equal(shareFailureLine(new GrafanaError('network', 'x')), SHARE_FAILED_LINE);
  assert.equal(shareFailureLine(new Error('x')), SHARE_FAILED_LINE);
});
