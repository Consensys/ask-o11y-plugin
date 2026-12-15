/**
 * Tests for `health.ts` — real HTTP on an ephemeral port, no Slack.
 */
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { portOf, startHealthServer, waitForListening, type HealthServer } from './health.ts';

const servers: HealthServer[] = [];

async function startServer(): Promise<{ server: HealthServer; base: string }> {
  const server = startHealthServer(0);
  servers.push(server);
  await waitForListening(server);
  return { server, base: `http://127.0.0.1:${portOf(server)}` };
}

after(async () => {
  await Promise.all(
    servers.map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
        })
    )
  );
});

test('binds an ephemeral port when given 0', async () => {
  const { base } = await startServer();
  const res = await fetch(`${base}/healthz`);
  assert.equal(res.status, 200);
  assert.ok(portOf(servers[servers.length - 1] as HealthServer) > 0);
});

test('/healthz is 200 and reports disconnected before the socket connects', async () => {
  const { base } = await startServer();
  const res = await fetch(`${base}/healthz`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, slack: 'disconnected' });
});

test('/readyz is 503 before connect and 200 after markConnected()', async () => {
  const { server, base } = await startServer();

  const before = await fetch(`${base}/readyz`);
  assert.equal(before.status, 503);
  assert.equal(((await before.json()) as { ok: boolean }).ok, false);

  server.markConnected();

  const afterConnect = await fetch(`${base}/readyz`);
  assert.equal(afterConnect.status, 200);
  assert.deepEqual(await afterConnect.json(), { ok: true, slack: 'connected' });
});

test('markDisconnected() flips readiness back to 503', async () => {
  const { server, base } = await startServer();
  server.markConnected();
  assert.equal((await fetch(`${base}/readyz`)).status, 200);
  server.markDisconnected();
  assert.equal((await fetch(`${base}/readyz`)).status, 503);
});

test('an unknown path is 404 with an empty body', async () => {
  const { base } = await startServer();
  const res = await fetch(`${base}/nope`);
  assert.equal(res.status, 404);
  assert.equal(await res.text(), '');
});

test('/healthz ignores a query string', async () => {
  const { base } = await startServer();
  const res = await fetch(`${base}/healthz?probe=1`);
  assert.equal(res.status, 200);
});

test('a non-GET method does not reach the health routes', async () => {
  const { base } = await startServer();
  const res = await fetch(`${base}/healthz`, { method: 'POST' });
  assert.equal(res.status, 404);
});
