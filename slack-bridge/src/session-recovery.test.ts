/**
 * A session the plugin dropped must not cost the user an answer, and a short
 * natural request for the link must be read as one. All network is a fake.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SlackBridgeConfig } from './config.ts';
import type { FetchLike } from './grafana.ts';
import { BROKEN_LINE, runAnswer, type BridgeDeps, type ChatSurface } from './index.ts';
import { SessionStore } from './sessions.ts';
import { isShareCommand } from './share.ts';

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

type Post = { channel: string; thread_ts?: string; text: string };
type Update = { channel: string; ts: string; text: string };

function fakeChat(): { chat: ChatSurface; posts: Post[]; updates: Update[] } {
  const posts: Post[] = [];
  const updates: Update[] = [];
  const chat: ChatSurface = {
    async post(args) {
      posts.push(args);
      return { ts: `ts-${String(posts.length)}` };
    },
    async update(args) {
      updates.push(args);
    },
  };
  return { chat, posts, updates };
}

function loggerLines(): {
  logger: { error: (line: string) => void; info: (line: string) => void };
  lines: string[];
} {
  const lines: string[] = [];
  return {
    logger: {
      error(line: string): void {
        lines.push(line);
      },
      info(line: string): void {
        lines.push(line);
      },
    },
    lines,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function streamResponse(frames: Array<{ type: string; data: unknown; sequence?: number }>): Response {
  const text = frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join('');
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(text));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

type Call = { method: string; body: Record<string, unknown> };

/** Answer each call in order; record its method and JSON body. The last repeats. */
function recordingFetch(responses: Array<() => Response>): {
  fetchImpl: FetchLike;
  calls: Call[];
  starts: () => Call[];
} {
  const calls: Call[] = [];
  let index = 0;
  const fetchImpl: FetchLike = async (_url, init) => {
    const body =
      typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    calls.push({ method: init?.method ?? 'GET', body });
    const next = responses[Math.min(index, responses.length - 1)];
    index += 1;
    if (next === undefined) {
      throw new Error('unexpected fetch');
    }
    return next();
  };
  return {
    fetchImpl,
    calls,
    starts: () => calls.filter((call) => call.method === 'POST'),
  };
}

const ANSWER_FRAMES = [
  { type: 'content', data: { content: 'found it' }, sequence: 1 },
  { type: 'done', data: { toolCallCount: 1 }, sequence: 2 },
];

function deps(
  fetchImpl: FetchLike,
  chat: ChatSurface,
  sessions: SessionStore,
  logger: { error: (line: string) => void; info?: (line: string) => void }
): BridgeDeps {
  return { config: CONFIG, chat, sessions, logger, fetch: fetchImpl };
}

test('a 404 on a done session retries once without the session id and answers', async () => {
  const chat = fakeChat();
  const store = new SessionStore();
  store.set('C1', '1.0', 'gone');
  const net = recordingFetch([
    () => new Response('session not found', { status: 404 }),
    () => jsonResponse({ runId: 'r2', sessionId: 's2' }),
    () => streamResponse(ANSWER_FRAMES),
  ]);

  const outcome = await runAnswer(deps(net.fetchImpl, chat.chat, store, loggerLines().logger), {
    channel: 'C1',
    rootTs: '1.0',
    placeholderTs: '1.1',
    question: 'why?',
  });

  assert.equal(outcome, 'answered');
  assert.equal(net.starts().length, 2);
  assert.equal(net.starts()[0]?.body.sessionId, 'gone');
  assert.equal(net.starts()[1]?.body.sessionId, undefined);
  assert.match(chat.updates[0]?.text ?? '', /^found it\n\n_1 checks · \d+s_$/);
  assert.equal(store.get('C1', '1.0'), 's2');
});

test('a 404 on a first run posts the broken line and starts nothing else', async () => {
  const chat = fakeChat();
  const net = recordingFetch([() => new Response('session not found', { status: 404 })]);

  const outcome = await runAnswer(
    deps(net.fetchImpl, chat.chat, new SessionStore(), loggerLines().logger),
    { channel: 'C1', rootTs: '1.0', placeholderTs: '1.1', question: 'why?' }
  );

  assert.equal(outcome, 'failed');
  assert.equal(net.starts().length, 1);
  assert.equal(chat.updates[0]?.text, BROKEN_LINE);
});

test('a 404 on the session then a 500 on the retry posts the broken line', async () => {
  const chat = fakeChat();
  const store = new SessionStore();
  store.set('C1', '1.0', 'gone');
  const net = recordingFetch([
    () => new Response('session not found', { status: 404 }),
    () => new Response('boom', { status: 500 }),
  ]);

  const outcome = await runAnswer(deps(net.fetchImpl, chat.chat, store, loggerLines().logger), {
    channel: 'C1',
    rootTs: '1.0',
    placeholderTs: '1.1',
    question: 'why?',
  });

  assert.equal(outcome, 'failed');
  assert.equal(net.starts().length, 2);
  assert.equal(chat.updates[0]?.text, BROKEN_LINE);
});

test('the recovery logs one line with the thread, never the token', async () => {
  const chat = fakeChat();
  const store = new SessionStore();
  store.set('C1', '1.0', 'gone');
  const log = loggerLines();
  const net = recordingFetch([
    () => new Response('session not found', { status: 404 }),
    () => jsonResponse({ runId: 'r2', sessionId: 's2' }),
    () => streamResponse(ANSWER_FRAMES),
  ]);

  await runAnswer(deps(net.fetchImpl, chat.chat, store, log.logger), {
    channel: 'C1',
    rootTs: '1.0',
    placeholderTs: '1.1',
    question: 'why?',
  });

  const recovery = log.lines.filter((line) => line.includes('session gone'));
  assert.equal(recovery.length, 1);
  assert.match(recovery[0] ?? '', /channel=C1 ts=1\.0/);
  assert.ok(log.lines.every((line) => !line.includes('glsa_super_secret')));
});

test('a short natural request for the link is a share command', () => {
  assert.equal(isShareCommand('gimmy a shared link to that session'), true);
  assert.equal(isShareCommand('can you share a link'), true);
  assert.equal(isShareCommand('permalink please'), true);
  assert.equal(isShareCommand('give me the link'), true);
  assert.equal(isShareCommand('  Give   Me The LINK  '), true);
});

test('a question that mentions sharing or linking stays a question', () => {
  assert.equal(isShareCommand('share the dashboard with the team'), false);
  assert.equal(isShareCommand('link these two alerts'), false);
  assert.equal(isShareCommand('what is the link between CPU and latency'), false);
  assert.equal(isShareCommand('share it with the team please'), false);
  assert.equal(isShareCommand(''), false);
  assert.equal(isShareCommand('can you share a link?'), false);
});
