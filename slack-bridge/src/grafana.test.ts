/**
 * Tests for `grafana.ts` — fake fetch, no network.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  GrafanaError,
  RunCancelledError,
  cancelRun,
  kindForStatus,
  redact,
  startRun,
  streamRun,
  stripUrls,
  type FetchLike,
  type GrafanaDeps,
} from './grafana.ts';

const DEPS: GrafanaDeps = {
  baseUrl: 'https://g.example.com',
  token: 'glsa_super_secret',
  pluginId: 'consensys-asko11y-app',
  runTimeoutSeconds: 600,
};

type Frame = { type: string; data: unknown; sequence?: number };

function sseText(frames: Frame[]): string {
  return frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join('');
}

function streamResponse(text: string, status = 200): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(text));
      controller.close();
    },
  });
  return new Response(stream, { status, headers: { 'content-type': 'text/event-stream' } });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** Answers each fetch call from `responses`, in order. */
function sequenced(responses: Array<Response | (() => Response)>): { fetch: FetchLike; calls: string[] } {
  const calls: string[] = [];
  let index = 0;
  const fetchImpl: FetchLike = async (url) => {
    calls.push(url);
    const next = responses[Math.min(index, responses.length - 1)];
    index += 1;
    if (next === undefined) {
      throw new Error('unexpected fetch');
    }
    return typeof next === 'function' ? next() : next;
  };
  return { fetch: fetchImpl, calls };
}

test('kindForStatus maps every HTTP family the bridge distinguishes', () => {
  assert.equal(kindForStatus(401), 'auth');
  assert.equal(kindForStatus(403), 'auth');
  assert.equal(kindForStatus(429), 'rate_limit');
  assert.equal(kindForStatus(400), 'bad_request');
  assert.equal(kindForStatus(404), 'bad_request');
  assert.equal(kindForStatus(500), 'server');
  assert.equal(kindForStatus(503), 'server');
});

test('redact removes bearer headers and any literal token', () => {
  assert.equal(
    redact('Authorization: Bearer glsa_abc', ['glsa_abc']),
    'Authorization: Bearer [redacted]'
  );
  assert.equal(redact('token glsa_abc leaked', ['glsa_abc']), 'token [redacted] leaked');
});

test('startRun posts the message, the optional session and the org name', async () => {
  let seen: { url: string; init?: { method?: string; headers?: Record<string, string>; body?: string } } =
    { url: '' };
  const fetchImpl: FetchLike = async (url, init) => {
    seen = { url, init };
    return jsonResponse({ runId: 'r1', sessionId: 's1', status: 'running' });
  };
  const run = await startRun(
    { ...DEPS, orgName: 'consensys', fetch: fetchImpl },
    { message: 'why slow?', sessionId: 'prior' }
  );
  assert.deepEqual(run, { runId: 'r1', sessionId: 's1' });
  assert.equal(
    seen.url,
    'https://g.example.com/api/plugins/consensys-asko11y-app/resources/api/agent/run'
  );
  assert.equal(seen.init?.method, 'POST');
  assert.equal(seen.init?.headers?.Authorization, 'Bearer glsa_super_secret');
  assert.deepEqual(JSON.parse(seen.init?.body ?? '{}'), {
    message: 'why slow?',
    sessionId: 'prior',
    orgName: 'consensys',
  });
});

test('startRun omits sessionId and orgName when they are empty', async () => {
  let body = '';
  const fetchImpl: FetchLike = async (_url, init) => {
    body = init.body ?? '';
    return jsonResponse({ runId: 'r1', sessionId: 's1' });
  };
  await startRun({ ...DEPS, fetch: fetchImpl }, { message: 'hello' });
  assert.deepEqual(JSON.parse(body), { message: 'hello' });
});

test('startRun maps auth, rate limit, bad request and server status', async () => {
  const cases: Array<[number, GrafanaError['kind']]> = [
    [401, 'auth'],
    [403, 'auth'],
    [429, 'rate_limit'],
    [400, 'bad_request'],
    [500, 'server'],
  ];
  for (const [status, kind] of cases) {
    const fetchImpl: FetchLike = async () => new Response("'message' is required", { status });
    await assert.rejects(
      () => startRun({ ...DEPS, fetch: fetchImpl }, { message: 'x' }),
      (error: unknown) => {
        assert.ok(error instanceof GrafanaError);
        assert.equal(error.kind, kind);
        assert.equal(error.status, status);
        assert.ok(!error.message.includes('glsa_super_secret'));
        return true;
      }
    );
  }
});

test('stripUrls reduces a URL to scheme, host and path', () => {
  assert.equal(
    stripUrls('GET http://user:pass@grafana:3000/a/b?token=secret#x failed (502)'),
    'GET http://grafana:3000/a/b failed (502)'
  );
});

test('stripUrls leaves a bare host URL and a URL-free string alone', () => {
  assert.equal(stripUrls('see https://grafana:3000 for details'), 'see https://grafana:3000 for details');
  assert.equal(stripUrls('connect ECONNREFUSED 127.0.0.1:3000'), 'connect ECONNREFUSED 127.0.0.1:3000');
});

test('stripUrls replaces a fragment new URL rejects with [url]', () => {
  assert.equal(stripUrls('bad https://[oops here'), 'bad [url] here');
});

test('startRun strips userinfo and the query from a URL in a network error', async () => {
  const fetchImpl: FetchLike = async () => {
    throw new Error('proxy rejected https://u:p@h/x?token=abc');
  };
  await assert.rejects(
    () => startRun({ ...DEPS, fetch: fetchImpl }, { message: 'x' }),
    (error: unknown) => {
      assert.ok(error instanceof GrafanaError);
      assert.ok(error.message.includes('https://h/x'));
      assert.ok(!error.message.includes('u:p'));
      assert.ok(!error.message.includes('token=abc'));
      return true;
    }
  );
});

test('startRun turns a thrown fetch into a network error and redacts the token', async () => {
  const fetchImpl: FetchLike = async () => {
    throw new Error('connect ECONNREFUSED (Bearer glsa_super_secret)');
  };
  await assert.rejects(
    () => startRun({ ...DEPS, fetch: fetchImpl }, { message: 'x' }),
    (error: unknown) => {
      assert.ok(error instanceof GrafanaError);
      assert.equal(error.kind, 'network');
      assert.ok(!error.message.includes('glsa_super_secret'));
      return true;
    }
  );
});

test('startRun rejects a response without a runId', async () => {
  const fetchImpl: FetchLike = async () => jsonResponse({ status: 'running' });
  await assert.rejects(
    () => startRun({ ...DEPS, fetch: fetchImpl }, { message: 'x' }),
    (error: unknown) => error instanceof GrafanaError && error.kind === 'server'
  );
});

test('streamRun concatenates content and reads the done count', async () => {
  const fetchImpl: FetchLike = async () =>
    streamResponse(
      sseText([
        { type: 'run_started', data: {}, sequence: 1 },
        { type: 'tool_call_result', data: { id: 't1', name: 'query', content: '', isError: false }, sequence: 2 },
        { type: 'final_report', data: { summary: 'it is slow' }, sequence: 3 },
        { type: 'content', data: { content: 'Hello ' }, sequence: 4 },
        { type: 'content', data: { content: 'world' }, sequence: 5 },
        { type: 'done', data: { toolCallCount: 3, totalTokens: 10 }, sequence: 6 },
      ])
    );
  const result = await streamRun({ ...DEPS, fetch: fetchImpl }, 'r1');
  assert.equal(result.content, 'Hello world');
  assert.equal(result.toolCallCount, 3);
  assert.deepEqual(result.finalReport, { summary: 'it is slow' });
  assert.ok(result.elapsedMs >= 0);
});

test('streamRun throws the kind carried by an error frame', async () => {
  const fetchImpl: FetchLike = async () =>
    streamResponse(
      sseText([
        { type: 'content', data: { content: 'partial' }, sequence: 1 },
        { type: 'error', data: { message: 'rate limited', statusCode: 429, retryable: true }, sequence: 2 },
      ])
    );
  await assert.rejects(
    () => streamRun({ ...DEPS, fetch: fetchImpl }, 'r1'),
    (error: unknown) =>
      error instanceof GrafanaError && error.kind === 'rate_limit' && error.message === 'rate limited'
  );
});

test('a close without a terminal frame reconnects and replays the run', async () => {
  const { fetch } = sequenced([
    () => streamResponse(sseText([{ type: 'run_started', data: {}, sequence: 1 }])),
    () =>
      streamResponse(
        sseText([
          { type: 'run_started', data: {}, sequence: 1 },
          { type: 'content', data: { content: 'the answer' }, sequence: 2 },
          { type: 'done', data: { toolCallCount: 1 }, sequence: 3 },
        ])
      ),
  ]);
  const result = await streamRun({ ...DEPS, fetch, sleep: async () => undefined }, 'r1');
  assert.equal(result.content, 'the answer');
  assert.equal(result.toolCallCount, 1);
});

test('replayed frames at or below the last sequence are not appended twice', async () => {
  const { fetch } = sequenced([
    () =>
      streamResponse(
        sseText([
          { type: 'content', data: { content: 'hello' }, sequence: 1 },
          { type: 'content', data: { content: ' there' }, sequence: 2 },
        ])
      ),
    () =>
      streamResponse(
        sseText([
          { type: 'content', data: { content: 'hello' }, sequence: 1 },
          { type: 'content', data: { content: ' there' }, sequence: 2 },
          { type: 'content', data: { content: ' friend' }, sequence: 3 },
          { type: 'done', data: { toolCallCount: 0 }, sequence: 4 },
        ])
      ),
  ]);
  const result = await streamRun({ ...DEPS, fetch, sleep: async () => undefined }, 'r1');
  assert.equal(result.content, 'hello there friend');
});

test('an error frame on a later connection is still terminal', async () => {
  const { fetch } = sequenced([
    () => streamResponse(sseText([{ type: 'content', data: { content: 'x' }, sequence: 1 }])),
    () =>
      streamResponse(
        sseText([{ type: 'error', data: { message: 'boom', statusCode: 500 }, sequence: 2 }])
      ),
  ]);
  await assert.rejects(
    () => streamRun({ ...DEPS, fetch, sleep: async () => undefined }, 'r1'),
    (error: unknown) => error instanceof GrafanaError && error.kind === 'server'
  );
});

test('reconnect attempts are bounded and the backoff doubles to a 2s cap', async () => {
  const delays: number[] = [];
  const fetchImpl: FetchLike = async () =>
    streamResponse(sseText([{ type: 'run_started', data: {}, sequence: 1 }]));
  await assert.rejects(
    () =>
      streamRun(
        {
          ...DEPS,
          fetch: fetchImpl,
          sleep: async (ms) => {
            delays.push(ms);
          },
        },
        'r1'
      ),
    (error: unknown) => error instanceof GrafanaError && error.kind === 'network'
  );
  assert.deepEqual(delays, [250, 500, 1000, 2000, 2000, 2000, 2000, 2000, 2000, 2000, 2000, 2000]);
});

test('an expired deadline fails instead of starting another attempt', async () => {
  let calls = 0;
  const fetchImpl: FetchLike = async () => {
    calls += 1;
    return streamResponse(sseText([{ type: 'run_started', data: {}, sequence: 1 }]));
  };
  const startedAt = Date.now();
  let clock = startedAt;
  const now = (): number => {
    clock += 31_000;
    return clock;
  };
  await assert.rejects(
    () =>
      streamRun({ ...DEPS, runTimeoutSeconds: 30, fetch: fetchImpl, sleep: async () => undefined, now }, 'r1'),
    (error: unknown) => error instanceof GrafanaError && error.kind === 'network'
  );
  assert.equal(calls, 1);
});

test('an HTTP failure while opening the stream keeps its category', async () => {
  const fetchImpl: FetchLike = async () => new Response('nope', { status: 403 });
  await assert.rejects(
    () => streamRun({ ...DEPS, fetch: fetchImpl }, 'r1'),
    (error: unknown) => error instanceof GrafanaError && error.kind === 'auth'
  );
});

test('cancelRun POSTs the cancel endpoint on the authenticated path', async () => {
  let seen: { url: string; init?: { method?: string; headers?: Record<string, string> } } = { url: '' };
  const fetchImpl: FetchLike = async (url, init) => {
    seen = { url, init };
    return jsonResponse({ status: 'cancelled' });
  };
  await cancelRun({ ...DEPS, fetch: fetchImpl }, 'r1');
  assert.equal(
    seen.url,
    'https://g.example.com/api/plugins/consensys-asko11y-app/resources/api/agent/runs/r1/cancel'
  );
  assert.equal(seen.init?.method, 'POST');
  assert.equal(seen.init?.headers?.Authorization, 'Bearer glsa_super_secret');
});

test('cancelRun resolves on 409, because the run already ended', async () => {
  const fetchImpl: FetchLike = async () => new Response('', { status: 409 });
  await cancelRun({ ...DEPS, fetch: fetchImpl }, 'r1');
});

test('cancelRun throws a typed failure on any other status, without the body', async () => {
  const fetchImpl: FetchLike = async () => new Response('echo glsa_super_secret', { status: 500 });
  await assert.rejects(
    () => cancelRun({ ...DEPS, fetch: fetchImpl }, 'r1'),
    (error: unknown) => {
      assert.ok(error instanceof GrafanaError);
      assert.equal(error.kind, 'server');
      assert.equal(error.status, 500);
      assert.ok(!error.message.includes('glsa_super_secret'));
      return true;
    }
  );
});

test('streamRun with an already-aborted signal is cancelled before any fetch', async () => {
  let calls = 0;
  const fetchImpl: FetchLike = async () => {
    calls += 1;
    return streamResponse(sseText([{ type: 'done', data: {}, sequence: 1 }]));
  };
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    () => streamRun({ ...DEPS, fetch: fetchImpl }, 'r1', { signal: controller.signal }),
    (error: unknown) => error instanceof RunCancelledError && error.message === 'run cancelled'
  );
  assert.equal(calls, 0);
});

test('aborting mid-stream rejects promptly as cancelled', async () => {
  const fetchImpl: FetchLike = () => new Promise<Response>(() => undefined);
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, 5);
  await assert.rejects(
    () => streamRun({ ...DEPS, fetch: fetchImpl }, 'r1', { signal: controller.signal }),
    (error: unknown) => error instanceof RunCancelledError
  );
  clearTimeout(timer);
});

test('a cancelled reconnect sleep rejects as cancelled, not as a network failure', async () => {
  const controller = new AbortController();
  const fetchImpl: FetchLike = async () =>
    streamResponse(sseText([{ type: 'run_started', data: {}, sequence: 1 }]));
  const timer = setTimeout(() => {
    controller.abort();
  }, 5);
  await assert.rejects(
    () =>
      streamRun(
        {
          ...DEPS,
          fetch: fetchImpl,
          sleep: () => new Promise(() => undefined),
        },
        'r1',
        { signal: controller.signal }
      ),
    (error: unknown) => error instanceof RunCancelledError
  );
  clearTimeout(timer);
});
