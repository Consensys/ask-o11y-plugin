/**
 * Regression tests for the 13 review fixes. Every network call is a fake.
 *
 * Each test asserts what a user or an operator can observe: a post count, a
 * placeholder's text, an HTTP status, or the kind of a rejection.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { App } from '@slack/bolt';
import type { WebClient } from '@slack/web-api';
import type { SlackBridgeConfig } from './config.ts';
import type { FetchLike } from './grafana.ts';
import { GrafanaError, streamRun } from './grafana.ts';
import type { HealthServer } from './health.ts';
import { portOf, startHealthServer, waitForListening } from './health.ts';
import {
  BROKEN_LINE,
  PLACEHOLDER,
  describeText,
  log,
  registerHandlers,
  runAnswer,
  type BridgeDeps,
  type BridgeLogger,
  type ChatSurface,
} from './index.ts';
import { QUEUE_OVERFLOW, RUNNING, setReaction } from './reactions.ts';
import { MAX_PENDING_PER_LANE, RunRegistry, laneKey } from './runs.ts';
import { SessionStore } from './sessions.ts';
import { shareSession, type ShareDeps } from './share.ts';

const CONFIG: SlackBridgeConfig = {
  botToken: 'xoxb-test',
  appToken: 'xapp-test',
  healthPort: 0,
  logLevel: 'error',
  // Unroutable on purpose: a run reached by mistake fails fast, no real socket.
  grafanaUrl: 'http://127.0.0.1:1',
  grafanaToken: 'glsa_super_secret',
  pluginId: 'consensys-asko11y-app',
  orgName: '',
  runTimeoutSeconds: 5,
};

const LOG_CONFIG: SlackBridgeConfig = { ...CONFIG, logLevel: 'info' };

const DONE = { type: 'done', data: { toolCallCount: 1 }, sequence: 9 };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function streamText(frames: Array<{ type: string; data: unknown; sequence?: number }>, status = 200): Response {
  const text = frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join('');
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(text));
      controller.close();
    },
  });
  return new Response(stream, { status, headers: { 'content-type': 'text/event-stream' } });
}

/** Answer each call from a list, in order; the last one repeats. */
function sequenced(responses: Array<Response | (() => Response)>): FetchLike {
  let index = 0;
  return async () => {
    const next = responses[Math.min(index, responses.length - 1)];
    index += 1;
    if (next === undefined) {
      throw new Error('unexpected fetch');
    }
    return typeof next === 'function' ? next() : next;
  };
}

const quiet: BridgeLogger = { error: (): void => undefined };

function bridgeDeps(fetchImpl: FetchLike, chat: ChatSurface): BridgeDeps {
  return {
    config: { ...CONFIG, grafanaUrl: 'https://g.example.com' },
    chat,
    sessions: new SessionStore(),
    logger: quiet,
    fetch: fetchImpl,
  };
}

function recorderChat(): {
  chat: ChatSurface;
  posts: Array<{ channel: string; thread_ts?: string; text: string }>;
  updates: Array<{ channel: string; ts: string; text: string }>;
} {
  const posts: Array<{ channel: string; thread_ts?: string; text: string }> = [];
  const updates: Array<{ channel: string; ts: string; text: string }> = [];
  return {
    chat: {
      async post(args) {
        posts.push(args);
        return { ts: `ts-${String(posts.length)}` };
      },
      async update(args) {
        updates.push(args);
      },
    },
    posts,
    updates,
  };
}

type HandlerArgs = { event: Record<string, unknown>; client: WebClient };
type MentionHandler = (args: HandlerArgs) => Promise<void>;

/** Bolt app stub: keeps the handlers `registerHandlers` registers. */
function fakeApp(): {
  app: App;
  mention: (event: Record<string, unknown>, client: WebClient) => Promise<void>;
} {
  const handlers = new Map<string, MentionHandler>();
  const app = {
    event(name: string, handler: MentionHandler): void {
      handlers.set(name, handler);
    },
    message(): void {
      // The DM handler is not under test.
    },
  } as unknown as App;
  return {
    app,
    async mention(event, client): Promise<void> {
      const handler = handlers.get('app_mention');
      assert.ok(handler !== undefined, 'app_mention handler is registered');
      await handler({ event, client });
    },
  };
}

/** A WebClient stub: chat posts and reactions are recorded, nothing else. */
function fakeClient(): {
  client: WebClient;
  posts: Array<{ channel: string; thread_ts?: string; text: string }>;
  updates: Array<{ channel: string; ts: string; text: string }>;
} {
  const posts: Array<{ channel: string; thread_ts?: string; text: string }> = [];
  const updates: Array<{ channel: string; ts: string; text: string }> = [];
  const client = {
    chat: {
      async postMessage(args: { channel: string; thread_ts?: string; text: string }) {
        posts.push(args);
        return { ok: true, ts: `ts-${String(posts.length)}` };
      },
      async update(args: { channel: string; ts: string; text: string }) {
        updates.push(args);
        return { ok: true };
      },
    },
    reactions: {
      async add() {
        return { ok: true };
      },
      async remove() {
        return { ok: true };
      },
    },
  } as unknown as WebClient;
  return { client, posts, updates };
}

const wait = (ms: number): Promise<void> =>
  new Promise((render) => {
    setTimeout(render, ms);
  });

/** Capture `process.stdout.write` for the duration of `work`. */
async function captureStdout<T>(work: () => Promise<T> | T): Promise<{ result: T; lines: string[] }> {
  const lines: string[] = [];
  const original = process.stdout.write;
  process.stdout.write = ((chunk: unknown) => {
    lines.push(String(chunk));
    return true;
  }) as typeof process.stdout.write;
  try {
    const result = await work();
    return { result, lines };
  } finally {
    process.stdout.write = original;
  }
}

// 1. Bot messages never start a run and never post.
test('item1: a bot mention starts no run and posts nothing', async () => {
  const { app, mention } = fakeApp();
  const { client, posts, updates } = fakeClient();
  registerHandlers(app, CONFIG, 'UBOT', 'T1');

  await mention(
    { channel: 'C1', ts: '1.0', text: '<@UBOT> why is it slow?', user: 'UBOT', bot_id: 'B1' },
    client
  );
  await wait(50);

  assert.equal(posts.length, 0);
  assert.equal(updates.length, 0);
});

// 2. A Slack Connect outsider is ignored; the same event from our team runs.
test('item2: an external team mention is ignored and our team mention runs', async () => {
  const outsider = fakeApp();
  const outsiderClient = fakeClient();
  registerHandlers(outsider.app, CONFIG, 'UBOT', 'T1');

  await outsider.mention(
    { channel: 'C9', ts: '1.0', text: '<@UBOT> leaking?', user: 'U9', team: 'T-OTHER' },
    outsiderClient.client
  );
  await wait(50);
  assert.equal(outsiderClient.posts.length, 0);
  assert.equal(outsiderClient.updates.length, 0);

  const insider = fakeApp();
  const insiderClient = fakeClient();
  registerHandlers(insider.app, CONFIG, 'UBOT', 'T1');

  await insider.mention(
    { channel: 'C1', ts: '2.0', text: '<@UBOT> why?', user: 'U1', team: 'T1' },
    insiderClient.client
  );
  for (let i = 0; i < 20 && insiderClient.posts.length === 0; i += 1) {
    await wait(5);
  }
  assert.equal(insiderClient.posts[0]?.text, PLACEHOLDER);
});

// 3. A redelivered mention yields one run and the duplicate marker.
test('item3: the same question submitted twice runs once and returns null', () => {
  const runs: string[] = [];
  const registry = new RunRegistry();
  const args = {
    channel: 'C1',
    rootTs: '1.0',
    questionTs: 'q1',
    question: 'why?',
    run: (): void => {
      runs.push('q1');
    },
  };

  assert.equal(registry.submit(args), RUNNING);
  assert.equal(registry.submit(args), null);
  assert.deepEqual(runs, ['q1']);

  // The drop is keyed on the question, not "one per lane": a second, distinct
  // question in the same lane is still queued.
  const second = registry.submit({ ...args, questionTs: 'q2', question: 'and again?' });
  assert.notEqual(second, null);
  assert.equal(registry.queueLength(laneKey('C1', '1.0')), 1);
});

// 4. The sixth pending question overflows; a finish frees the lane again.
test('item4: the sixth pending question overflows and a finish frees the lane', () => {
  const started: string[] = [];
  const registry = new RunRegistry();
  const lane = laneKey('C1', '1.0');
  const submit = (ts: string): string | null =>
    registry.submit({
      channel: 'C1',
      rootTs: '1.0',
      questionTs: ts,
      question: 'q?',
      run: (): void => {
        started.push(ts);
      },
    });

  submit('q0');
  for (let i = 1; i <= MAX_PENDING_PER_LANE; i += 1) {
    assert.notEqual(submit(`q${String(i)}`), QUEUE_OVERFLOW);
  }
  assert.equal(submit('q6'), QUEUE_OVERFLOW);
  // A sixth queue position also *maps* to the overflow glyph, so the glyph is
  // not the proof: the queue must have refused to grow.
  assert.equal(registry.queueLength(lane), MAX_PENDING_PER_LANE);
  assert.deepEqual(started, ['q0']);

  registry.finish(lane, 'q0', 'answered');

  assert.notEqual(submit('q7'), QUEUE_OVERFLOW);
});

// 5. A stop that lands while the run id is in flight cancels that run once.
test('item5: a stop during startRun posts one cancel and streams nothing', async () => {
  const calls: string[] = [];
  const chat = recorderChat();
  const controller = new AbortController();
  const fetchImpl: FetchLike = async (url) => {
    calls.push(url);
    // The abort arrives before `startRun` resolves, so the id must still be used.
    controller.abort();
    return jsonResponse({ runId: 'r9' });
  };

  const outcome = await runAnswer(bridgeDeps(fetchImpl, chat.chat), {
    channel: 'C1',
    rootTs: '1.0',
    placeholderTs: '1.1',
    question: 'why?',
    signal: controller.signal,
  });

  const cancels = calls.filter((url) => url.endsWith('/runs/r9/cancel'));
  assert.equal(cancels.length, 1, `exactly one cancel POST, saw: ${calls.join(' ')}`);
  assert.equal(calls.filter((url) => url.endsWith('/events')).length, 0);
  assert.equal(chat.updates.length, 0);
  assert.equal(outcome, 'cancelled');
});

test('item5: a normal run issues no cancel POST', async () => {
  const calls: string[] = [];
  const chat = recorderChat();
  const fetchImpl: FetchLike = async (url) => {
    calls.push(url);
    return url.endsWith('/run') ? jsonResponse({ runId: 'r1' }) : streamText([DONE]);
  };

  const outcome = await runAnswer(bridgeDeps(fetchImpl, chat.chat), {
    channel: 'C1',
    rootTs: '1.0',
    placeholderTs: '1.1',
    question: 'why?',
  });

  assert.deepEqual(calls.filter((url) => url.includes('/cancel')), []);
  assert.equal(chat.updates.length, 1);
  assert.equal(outcome, 'answered');
});

// 6. The log level gate.
test('item6: at warn an info line is dropped and a warn line is written', async () => {
  const { lines } = await captureStdout(() => {
    log('warn', '[test] info line', 'info');
    log('warn', '[test] warn line', 'warn');
    log('error', '[test] warn under error', 'warn');
  });

  assert.equal(lines.length, 1);
  assert.match(lines[0] ?? '', /\[test\] warn line/);
});

// 7. The mention log line describes the text, never prints it.
test('item7: a mention log line carries len= and a 6-hex hash, not the question', async () => {
  const question = 'why is the ingest queue slow?';
  const { app, mention } = fakeApp();
  const { client } = fakeClient();
  registerHandlers(app, LOG_CONFIG, 'UBOT', '');

  const { lines } = await captureStdout(() =>
    mention({ channel: 'C1', ts: '3.0', text: `<@UBOT> ${question}`, user: 'U1' }, client)
  );

  const joined = lines.join('');
  const mentionLine = lines.find((line) => line.includes('[mention]'));
  assert.ok(mentionLine !== undefined, `no mention line in: ${joined}`);
  assert.match(mentionLine, /len=\d+ hash=[0-9a-f]{6}/);
  assert.ok(!joined.includes(question), 'the question text must never be logged');
});

// 8. The share URL must stay on the Grafana origin.
test('item8: a share URL on another host is bad_request; a relative path resolves', async () => {
  const evil: ShareDeps = {
    baseUrl: 'https://g.example.com',
    token: 'glsa_super_secret',
    pluginId: 'consensys-asko11y-app',
    fetch: sequenced([
      jsonResponse({ id: 's1' }),
      jsonResponse({ shareId: 'sh1', shareUrl: '@evil.com/' }),
    ]),
  };

  await assert.rejects(
    () => shareSession(evil, 's1'),
    (error: unknown) => error instanceof GrafanaError && error.kind === 'bad_request'
  );

  const legit: ShareDeps = {
    ...evil,
    fetch: sequenced([
      jsonResponse({ id: 's1' }),
      jsonResponse({ shareId: 'sh2', shareUrl: '/d/abc/snapshot' }),
    ]),
  };
  const share = await shareSession(legit, 's1');
  assert.equal(share.url, 'https://g.example.com/d/abc/snapshot');
});

// 8b. The check is against the public origin, while API calls stay on the base URL.
test('item8b: a public URL sets the link origin and API calls stay on the base URL', async () => {
  const calls: string[] = [];
  const publicDeps: ShareDeps = {
    baseUrl: 'http://grafana:3000',
    publicUrl: 'https://grafana.example.com',
    token: 'glsa_super_secret',
    pluginId: 'consensys-asko11y-app',
    fetch: async (url) => {
      calls.push(String(url));
      return calls.length === 1
        ? jsonResponse({ id: 's1' })
        : jsonResponse({ shareId: 'sh1', shareUrl: '/d/abc/snapshot' });
    },
  };

  const share = await shareSession(publicDeps, 's1');
  assert.equal(share.url, 'https://grafana.example.com/d/abc/snapshot');
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(new URL(call).origin, 'http://grafana:3000');
  }

  // The evil host is not the base URL either: the reject must come from the
  // public-origin check, not from a base-URL comparison.
  const evilPublic: ShareDeps = {
    ...publicDeps,
    fetch: sequenced([
      jsonResponse({ id: 's1' }),
      jsonResponse({ shareId: 'sh2', shareUrl: 'https://evil.example/d/abc' }),
    ]),
  };
  await assert.rejects(
    () => shareSession(evilPublic, 's1'),
    (error: unknown) => error instanceof GrafanaError && error.kind === 'bad_request'
  );
});

// 9. A 5xx on the events GET retries; a 401 is terminal.
test('item9: a 503 events GET is retried and a 401 stays an auth failure', async () => {
  const retried: FetchLike = sequenced([
    new Response('restarting', { status: 503 }),
    streamText([
      { type: 'content', data: { content: 'the answer' }, sequence: 1 },
      DONE,
    ]),
  ]);
  const result = await streamRun(
    {
      baseUrl: 'https://g.example.com',
      token: 'glsa_super_secret',
      pluginId: 'consensys-asko11y-app',
      runTimeoutSeconds: 5,
      fetch: retried,
      sleep: async () => undefined,
    },
    'r1'
  );
  assert.equal(result.content, 'the answer');

  const attempts: string[] = [];
  const authFail: FetchLike = async (url) => {
    attempts.push(url);
    return new Response('unauthorized', { status: 401 });
  };
  await assert.rejects(
    () =>
      streamRun(
        {
          baseUrl: 'https://g.example.com',
          token: 'glsa_super_secret',
          pluginId: 'consensys-asko11y-app',
          runTimeoutSeconds: 5,
          fetch: authFail,
          sleep: async () => undefined,
        },
        'r1'
      ),
    (error: unknown) => error instanceof GrafanaError && error.kind === 'auth'
  );
  assert.equal(attempts.length, 1, 'a 401 is not retried');
});

// 10. Readiness follows the socket; liveness does not.
test('item10: /readyz is 503 after a disconnect and /healthz stays 200', async () => {
  const server: HealthServer = startHealthServer(0);
  await waitForListening(server);
  try {
    const base = `http://127.0.0.1:${String(portOf(server))}`;
    server.markDisconnected();

    assert.equal((await fetch(`${base}/readyz`)).status, 503);
    assert.equal((await fetch(`${base}/healthz`)).status, 200);

    server.markConnected();
    assert.equal((await fetch(`${base}/readyz`)).status, 200);
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
  }
});

// 11. A failed continuation post keeps chunk 1 in the placeholder.
test('item11: a rejected chunk-2 post keeps chunk 1 and never writes BROKEN', async () => {
  let postCall = 0;
  const posted: string[] = [];
  const updates: Array<{ channel: string; ts: string; text: string }> = [];
  const chat: ChatSurface = {
    async post(args) {
      postCall += 1;
      posted.push(args.text);
      if (postCall === 2) {
        throw new Error('slack is down');
      }
      return { ts: `ts-${String(postCall)}` };
    },
    async update(args) {
      updates.push(args);
    },
  };

  const content = Array.from(
    { length: 150 },
    (_, i) => `Step ${String(i)}: check the queue depth and the consumer lag.`
  ).join('\n');
  const fetchImpl = sequenced([
    jsonResponse({ runId: 'r1' }),
    streamText([
      { type: 'content', data: { content }, sequence: 1 },
      DONE,
    ]),
  ]);

  const outcome = await runAnswer(bridgeDeps(fetchImpl, chat), {
    channel: 'C1',
    rootTs: '1.0',
    question: 'why?',
  });

  assert.equal(outcome, 'answered');
  assert.equal(updates.length, 1, 'only chunk 1 reaches the placeholder');
  assert.ok((updates[0]?.text ?? '').startsWith('Step 0'));
  assert.notEqual(updates[0]?.text, BROKEN_LINE);
  assert.equal(postCall, 2, 'placeholder plus one failed continuation post');
});

// 12. Two overlapping reactions on one message serialise.
test('item12: concurrent setReaction calls add one glyph and remove one', async () => {
  const calls: string[] = [];
  const api = {
    async add(args: { name: string }) {
      calls.push(`add:${args.name}`);
      return {};
    },
    async remove(args: { name: string }) {
      calls.push(`remove:${args.name}`);
      return {};
    },
  };

  await Promise.all([
    setReaction(api, 'C1', 'msg-12', 'one', () => undefined),
    setReaction(api, 'C1', 'msg-12', 'two', () => undefined),
  ]);

  assert.deepEqual(calls, ['add:one', 'remove:one', 'add:two']);
});

// 13. The deployed image is pinned, never `latest`.
test('item13: the deploy manifest does not pin the image to latest', () => {
  const manifest = readFileSync(new URL('../../deploy/slack-bridge.yaml', import.meta.url), 'utf8');
  const images = manifest
    .split('\n')
    .filter((line) => line.includes('image:'))
    .map((line) => line.slice(line.indexOf('image:') + 'image:'.length).trim());

  assert.ok(images.length > 0, 'the manifest declares an image');
  for (const image of images) {
    assert.ok(!image.endsWith(':latest'), `image is ${image}`);
  }
});
