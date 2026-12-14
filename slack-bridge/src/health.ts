/**
 * Liveness and readiness over plain HTTP.
 *
 * Only two routes exist. `/healthz` answers while the process lives.
 * `/readyz` answers 503 until Socket Mode reports a connection, so a probe
 * does not route traffic to a bridge that cannot receive events.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export type HealthDeps = {
  /** Optional external connection source. Defaults to the internal flag. */
  isConnected?: () => boolean;
};

/** `http.Server` plus the switch the Socket Mode lifecycle flips. */
export type HealthServer = Server & {
  markConnected: () => void;
  markDisconnected: () => void;
};

const HOST = '0.0.0.0';

/** URL path only, without the query string, so `?x=1` still routes. */
function pathOf(req: IncomingMessage): string {
  const url = req.url ?? '';
  const query = url.indexOf('?');
  return query === -1 ? url : url.slice(0, query);
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function handler(deps: { isConnected: () => boolean }) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    const method = req.method ?? 'GET';
    const path = pathOf(req);

    if (method !== 'GET' && method !== 'HEAD') {
      sendJson(res, 404, {});
      return;
    }

    if (path === '/healthz') {
      const connected = deps.isConnected();
      sendJson(res, 200, { ok: true, slack: connected ? 'connected' : 'disconnected' });
      return;
    }

    if (path === '/readyz') {
      if (deps.isConnected()) {
        sendJson(res, 200, { ok: true, slack: 'connected' });
      } else {
        sendJson(res, 503, { ok: false, slack: 'disconnected' });
      }
      return;
    }

    // Unknown route: 404 with no body.
    res.writeHead(404, { 'Content-Length': 0 });
    res.end();
  };
}

/**
 * Listen on `port` (0 picks a free port) and return the server.
 *
 * `markConnected()` flips readiness; the caller flips it when Socket Mode
 * authenticates and again on disconnect.
 */
export function startHealthServer(port: number, deps: HealthDeps = {}): HealthServer {
  let connected = false;
  const isConnected = deps.isConnected ?? ((): boolean => connected);
  const server = createServer(handler({ isConnected })) as HealthServer;

  server.markConnected = (): void => {
    connected = true;
  };
  server.markDisconnected = (): void => {
    connected = false;
  };

  server.listen(port, HOST);
  return server;
}

/** Bound port of a started server; useful when `port` was 0. */
export function portOf(server: Server): number {
  const address = server.address() as AddressInfo | string | null;
  if (address === null || typeof address === 'string') {
    throw new Error('Health server is not listening on a TCP port');
  }
  return address.port;
}

/** Resolve once the server is listening, or reject on a listen error. */
export function waitForListening(server: Server): Promise<void> {
  if (server.listening) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const onError = (error: Error): void => {
      server.off('listening', onListening);
      reject(error);
    };
    const onListening = (): void => {
      server.off('error', onError);
      resolve();
    };
    server.once('listening', onListening);
    server.once('error', onError);
  });
}
