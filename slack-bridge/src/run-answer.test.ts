/**
 * Tests for the answer path: formatting, session memory and the fixed Slack
 * lines for every failure kind. All network is a fake fetch.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SlackBridgeConfig } from './config.ts';
import type { FetchLike } from './grafana.ts';
import { GrafanaError } from './grafana.ts';
import {
  AUTH_LINE,
  BROKEN_LINE,
  EMPTY_QUESTION,
  PLACEHOLDER,
  RATE_LIMIT_LINE,
  STOPPED_LINE,
  UNFINISHED_LINE,
  buildAnswer,
  failureLine,
  handleMention,
  runAnswer,
  stripMention,
  type BridgeDeps,
  type ChatSurface,
} from './index.ts';
import { SessionStore } from './sessions.ts';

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

function deps(fetchImpl: FetchLike): BridgeDeps {
  const { chat } = fakeChat();
  return {
    config: CONFIG,
    chat,
    sessions: new SessionStore(),
    logger: loggerLines().logger,
    fetch: fetchImpl,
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

/** Answer every call from a list, in order; the last one repeats. */
function sequenced(responses: Array<() => Response>): FetchLike {
  let index = 0;
  return async () => {
    const next = responses[Math.min(index, responses.length - 1)];
    index += 1;
    if (next === undefined) {
      throw new Error('unexpected fetch');
    }
    return next();
  };
}

test('stripMention removes the mention token and trims', () => {
  assert.equal(stripMention('<@U123ABC> why is it slow?'), 'why is it slow?');
  assert.equal(stripMention('<@U123ABC|ask o11y>   check errors  '), 'check errors');
  assert.equal(stripMention('<@U1>'), '');
  assert.equal(stripMention('<@U1>one <@U2> two'), 'one two');
});

test('buildAnswer converts markdown and appends the cost footer', () => {
  assert.equal(
    buildAnswer({
      content: '**Found it.**\n\nSee [runbook](https://x.test/rb).',
      finalReport: null,
      toolCallCount: 3,
      elapsedMs: 2000,
    }),
    '*Found it.*\n\nSee <https://x.test/rb|runbook>.\n\n_3 checks · 2s_'
  );
});

test('buildAnswer falls back to the report, its next steps and its gaps', () => {
  assert.equal(
    buildAnswer({
      content: '   ',
      finalReport: {
        summary: 'Root cause is the queue.',
        nextSteps: ['Check the consumer', 'Raise the limit'],
        gaps: ['No logs for the window'],
      },
      toolCallCount: 4,
      elapsedMs: 1500,
    }),
    'Root cause is the queue.\n\n• Check the consumer\n• Raise the limit\n\n_Gaps:_\n• No logs for the window\n\n_4 checks · 2s_'
  );
});

test('buildAnswer with no content and no report says the run did not finish', () => {
  assert.equal(
    buildAnswer({ content: '', finalReport: null, toolCallCount: 0, elapsedMs: 10 }),
    UNFINISHED_LINE
  );
});

test('every failure kind maps to its exact fixed Slack line', () => {
  assert.equal(failureLine(new GrafanaError('auth', 'detail')), AUTH_LINE);
  assert.equal(failureLine(new GrafanaError('rate_limit', 'detail')), RATE_LIMIT_LINE);
  assert.equal(failureLine(new GrafanaError('network', 'detail')), UNFINISHED_LINE);
  assert.equal(failureLine(new GrafanaError('bad_request', 'detail')), BROKEN_LINE);
  assert.equal(failureLine(new GrafanaError('server', 'detail')), BROKEN_LINE);
  assert.equal(failureLine(new Error('anything')), BROKEN_LINE);
  assert.equal(failureLine('a string'), BROKEN_LINE);
});

test('a 401 replaces the placeholder with the auth line and logs no token', async () => {
  const chat = fakeChat();
  const log = loggerLines();
  await runAnswer(
    { ...deps(async () => new Response('unauthorized', { status: 401 })), chat: chat.chat, logger: log.logger },
    { channel: 'C1', rootTs: '1.0', placeholderTs: '1.1', question: 'why?' }
  );
  assert.equal(chat.updates[0]?.text, AUTH_LINE);
  assert.ok(!chat.updates[0]?.text.includes('glsa_super_secret'));
  assert.ok(log.lines.length > 0);
});

test('a 429 replaces the placeholder with the rate-limit line', async () => {
  const chat = fakeChat();
  await runAnswer(
    { ...deps(async () => new Response('slow down', { status: 429 })), chat: chat.chat },
    { channel: 'C1', rootTs: '1.0', placeholderTs: '1.1', question: 'why?' }
  );
  assert.equal(chat.updates[0]?.text, RATE_LIMIT_LINE);
});

test('a 400 and a 500 replace the placeholder with the broken line', async () => {
  for (const status of [400, 500]) {
    const chat = fakeChat();
    await runAnswer(
      { ...deps(async () => new Response("'message' is required", { status })), chat: chat.chat },
      { channel: 'C1', rootTs: '1.0', placeholderTs: '1.1', question: 'why?' }
    );
    assert.equal(chat.updates[0]?.text, BROKEN_LINE);
  }
});

test('a thrown network failure replaces the placeholder with the unfinished line', async () => {
  const chat = fakeChat();
  const log = loggerLines();
  await runAnswer(
    {
      ...deps(async () => {
        throw new Error('socket hang up for glsa_super_secret');
      }),
      chat: chat.chat,
      logger: log.logger,
    },
    { channel: 'C1', rootTs: '1.0', placeholderTs: '1.1', question: 'why?' }
  );
  assert.equal(chat.updates[0]?.text, UNFINISHED_LINE);
  assert.ok(log.lines.every((line) => !line.includes('glsa_super_secret')));
});

test('a successful run replaces the placeholder and remembers the session', async () => {
  const chat = fakeChat();
  const store = new SessionStore();
  const fetchImpl = sequenced([
    () => jsonResponse({ runId: 'r1', sessionId: 's1', status: 'running' }),
    () =>
      streamResponse([
        { type: 'content', data: { content: '**Found it**' }, sequence: 1 },
        { type: 'done', data: { toolCallCount: 2 }, sequence: 2 },
      ]),
  ]);
  const bridge: BridgeDeps = { ...deps(fetchImpl), chat: chat.chat, sessions: store };
  await runAnswer(bridge, { channel: 'C1', rootTs: '1.0', placeholderTs: '1.1', question: 'why?' });

  const update = chat.updates[0];
  assert.ok(update !== undefined);
  assert.match(update.text, /^\*Found it\*\n\n_2 checks · \d+s_$/);
  assert.equal(store.get('C1', '1.0'), 's1');
  assert.equal(chat.posts.length, 0);
});

test('a mention with no question asks for one and starts no run', async () => {
  const chat = fakeChat();
  let fetched = false;
  await handleMention(
    {
      ...deps(async () => {
        fetched = true;
        return jsonResponse({});
      }),
      chat: chat.chat,
    },
    { channel: 'C1', ts: '1.0', text: '<@U123>   ' }
  );
  assert.equal(fetched, false);
  assert.deepEqual(chat.posts[0], { channel: 'C1', thread_ts: '1.0', text: EMPTY_QUESTION });
});

test('a mention posts the placeholder in the thread, then answers in it', async () => {
  const chat = fakeChat();
  const store = new SessionStore();
  const fetchImpl = sequenced([
    () => jsonResponse({ runId: 'r1', sessionId: 's1' }),
    () =>
      streamResponse([
        { type: 'content', data: { content: 'answer' }, sequence: 1 },
        { type: 'done', data: { toolCallCount: 0 }, sequence: 2 },
      ]),
  ]);
  const bridge: BridgeDeps = { ...deps(fetchImpl), chat: chat.chat, sessions: store };
  await handleMention(bridge, { channel: 'C1', ts: '2.0', text: '<@U123> why?', threadTs: '1.0' });

  assert.deepEqual(chat.posts[0], { channel: 'C1', thread_ts: '1.0', text: PLACEHOLDER });
  assert.equal(chat.posts[0]?.text, PLACEHOLDER);
  // The run is detached; wait for the placeholder replacement to land.
  for (let i = 0; i < 100 && chat.updates.length === 0; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.match(chat.updates[0]?.text ?? '', /^answer\n\n_0 checks · \d+s_$/);
});

test('a started run logs one line with the run id, never the token or the question', async () => {
  const chat = fakeChat();
  const log = loggerLines();
  const fetchImpl = sequenced([
    () => jsonResponse({ runId: 'run-7f3', sessionId: 's1' }),
    () =>
      streamResponse([
        { type: 'content', data: { content: 'answer' }, sequence: 1 },
        { type: 'done', data: { toolCallCount: 0 }, sequence: 2 },
      ]),
  ]);
  const bridge: BridgeDeps = { ...deps(fetchImpl), chat: chat.chat, logger: log.logger };

  await handleMention(bridge, {
    channel: 'C1',
    ts: '2.0',
    text: '<@U123> why is it slow?',
    threadTs: '1.0',
  });

  // The run is detached: wait for the started line to land.
  for (let i = 0; i < 100 && !log.lines.some((line) => line.includes('started runId=')); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }

  const started = log.lines.filter((line) => line.includes('started runId='));
  assert.equal(started.length, 1);
  const line = started[0] ?? '';
  assert.equal(line, '[run] started runId=run-7f3 channel=C1 ts=2.0');
  assert.ok(!line.includes('glsa_super_secret'));
  assert.ok(!line.includes('why is it slow?'));
});

test('a cancelled run replaces the placeholder with the stopped line, not a failure', async () => {
  const chat = fakeChat();
  const store = new SessionStore();
  let calls = 0;
  const fetchImpl: FetchLike = (_url) => {
    calls += 1;
    if (calls === 1) {
      return Promise.resolve(jsonResponse({ runId: 'r1', sessionId: 's1' }));
    }
    return new Promise<Response>(() => undefined);
  };
  const bridge: BridgeDeps = { ...deps(fetchImpl), chat: chat.chat, sessions: store };

  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, 5);
  const outcome = await runAnswer(bridge, {
    channel: 'C1',
    rootTs: '1.0',
    placeholderTs: '1.1',
    question: 'why?',
    signal: controller.signal,
  });
  clearTimeout(timer);

  assert.equal(outcome, 'cancelled');
  assert.equal(chat.updates[0]?.text, STOPPED_LINE);
  assert.equal(chat.posts.length, 0);
});
