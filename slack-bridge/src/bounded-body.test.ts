/**
 * Tests for the response-body rules: no body in an error, and a byte cap on
 * every JSON read. Fake fetch, no network.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  GrafanaError,
  MAX_RESPONSE_BYTES,
  readJsonBounded,
  startRun,
  type FetchLike,
  type GrafanaDeps,
} from './grafana.ts';

const DEPS: GrafanaDeps = {
  baseUrl: 'https://g.example.com',
  token: 'glsa_super_secret',
  pluginId: 'consensys-asko11y-app',
  runTimeoutSeconds: 600,
};

const encoder = new TextEncoder();

/** A body of at least `totalBytes`, streamed so no content-length is present. */
function bigStreamResponse(totalBytes: number): Response {
  const chunk = encoder.encode('x'.repeat(64 * 1024));
  let sent = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= totalBytes) {
        controller.close();
        return;
      }
      sent += chunk.byteLength;
      controller.enqueue(chunk);
    },
  });
  return new Response(stream);
}

function isGrafanaError(error: unknown, fragment: string): boolean {
  assert.ok(error instanceof GrafanaError, `expected a GrafanaError, got ${String(error)}`);
  assert.equal(error.kind, 'server');
  assert.ok(
    error.message.includes(fragment),
    `expected "${fragment}" in "${error.message}"`
  );
  return true;
}

test('startRun keeps the status code and never the response body', async () => {
  const fetchImpl: FetchLike = async () =>
    new Response('{"message":"secret details"}', {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });

  await assert.rejects(
    startRun({ ...DEPS, fetch: fetchImpl }, { message: 'x' }),
    (error: unknown) => {
      assert.ok(error instanceof GrafanaError);
      assert.equal(error.kind, 'bad_request');
      assert.equal(error.status, 400);
      assert.ok(error.message.includes('HTTP 400'), error.message);
      assert.ok(!error.message.includes('secret details'), error.message);
      return true;
    }
  );
});

test('readJsonBounded refuses a streamed body above the cap', async () => {
  const res = bigStreamResponse(Math.floor(MAX_RESPONSE_BYTES * 1.1));
  await assert.rejects(readJsonBounded(res, 'start run'), (error: unknown) =>
    isGrafanaError(error, 'start run: response too large')
  );
});

test('readJsonBounded refuses an oversized content-length without reading the body', async () => {
  const stream = new ReadableStream<Uint8Array>({
    pull() {
      throw new Error('the body was read');
    },
  });
  const res = new Response(stream, {
    headers: { 'content-length': String(MAX_RESPONSE_BYTES + 1) },
  });
  await assert.rejects(readJsonBounded(res, 'session'), (error: unknown) =>
    isGrafanaError(error, 'session: response too large')
  );
});

test('readJsonBounded returns a small JSON body unchanged', async () => {
  const value = await readJsonBounded(
    new Response(JSON.stringify({ runId: 'r1', nested: { ok: true } })),
    'share'
  );
  assert.deepEqual(value, { runId: 'r1', nested: { ok: true } });
});

test('readJsonBounded rejects a body that is not JSON', async () => {
  const res = new Response('not json at all');
  await assert.rejects(readJsonBounded(res, 'share'), (error: unknown) =>
    isGrafanaError(error, 'share: response was not JSON')
  );
});

test('readJsonBounded treats a JSON null as a parseable value', async () => {
  assert.equal(await readJsonBounded(new Response('null'), 'session'), null);
});
