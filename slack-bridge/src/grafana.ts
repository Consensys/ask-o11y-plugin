/**
 * HTTP client for the plugin's agent run endpoints.
 *
 * A run is started with one POST and then read as Server-Sent Events. The
 * event endpoint is a durable replay list, so a stream that closes without a
 * terminal frame is reconnected, not failed: frames already seen are skipped
 * by sequence number.
 */
import { createSSEParser, type SSEFrame } from './sse.ts';

/** Injected network call, so every test runs without a socket. */
export type FetchLike = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string;
    signal: AbortSignal;
  }
) => Promise<Response>;

export type GrafanaDeps = {
  baseUrl: string;
  token: string;
  pluginId: string;
  orgName?: string;
  runTimeoutSeconds: number;
  fetch?: FetchLike;
  /** Backoff sleeper; tests replace it to keep runs instant. */
  sleep?: (ms: number) => Promise<void>;
  /** Clock used for the deadline and the elapsed time; tests may freeze it. */
  now?: () => number;
};

export type GrafanaErrorKind = 'auth' | 'rate_limit' | 'bad_request' | 'server' | 'network';

/** Failure carrying the Slack-facing category. */
export class GrafanaError extends Error {
  readonly kind: GrafanaErrorKind;
  readonly status?: number;

  constructor(kind: GrafanaErrorKind, message: string, status?: number) {
    super(message);
    this.name = 'GrafanaError';
    this.kind = kind;
    if (status !== undefined) {
      this.status = status;
    }
  }
}

/**
 * The caller stopped the run.
 *
 * Not a `GrafanaError`: nothing failed, so it must never become a failure line.
 */
export class RunCancelledError extends Error {
  constructor() {
    super('run cancelled');
    this.name = 'RunCancelledError';
  }
}

export type FinalReport = {
  summary?: string;
  verdict?: string;
  confidence?: number;
  evidenceIds?: string[];
  gaps?: string[];
  nextSteps?: string[];
  hypotheses?: unknown[];
};

export type RunStart = { runId: string; sessionId?: string };

export type StreamResult = {
  content: string;
  finalReport: FinalReport | null;
  toolCallCount: number;
  elapsedMs: number;
};

/** Reconnect policy: 12 attempts, 250ms doubling to a 2s cap. */
const MAX_RECONNECTS = 12;
const FIRST_BACKOFF_MS = 250;
const MAX_BACKOFF_MS = 2000;

/** Map an HTTP status onto the Slack-facing category. */
export function kindForStatus(status: number): GrafanaErrorKind {
  if (status === 401 || status === 403) {
    return 'auth';
  }
  if (status === 429) {
    return 'rate_limit';
  }
  if (status >= 400 && status < 500) {
    return 'bad_request';
  }
  return 'server';
}

/** Remove `Authorization` headers and any literal secret from a log line. */
export function redact(text: string, secrets: readonly string[] = []): string {
  let out = text.replace(/Bearer\s+[^\s"',]+/gi, 'Bearer [redacted]');
  for (const secret of secrets) {
    if (secret !== '') {
      out = out.split(secret).join('[redacted]');
    }
  }
  return out;
}

/**
 * A URL token: stops at whitespace, quotes, `)`, `]` and `,`, so the text
 * around it survives intact.
 */
const URL_TOKEN = /https?:\/\/[^\s"')\],]+/gi;

/**
 * Reduce every URL in `text` to `scheme://host/path`.
 *
 * An error message from a foreign system may embed userinfo or a query string
 * that carries a token, so neither survives. A fragment that `new URL` rejects
 * becomes `[url]` instead of throwing. The rest of the text is untouched.
 */
export function stripUrls(text: string): string {
  return text.replace(URL_TOKEN, (match: string) => {
    let url: URL;
    try {
      url = new URL(match);
    } catch {
      return '[url]';
    }
    const path = url.pathname === '/' ? '' : url.pathname;
    return `${url.origin}${path}`;
  });
}

/** Largest JSON response the bridge will read, so a bad server cannot exhaust memory. */
export const MAX_RESPONSE_BYTES = 1_048_576;

/**
 * Read a JSON response body with a byte cap.
 *
 * `content-length` is checked first, so an oversized body is refused before its
 * bytes are read. Otherwise the body is read as a stream and the running total
 * is checked after every chunk. A parse failure is a server fault, never a
 * network one.
 */
export async function readJsonBounded(
  res: Response,
  label: string,
  maxBytes = MAX_RESPONSE_BYTES
): Promise<unknown> {
  const declared = res.headers.get('content-length');
  if (declared !== null) {
    const size = Number(declared);
    if (Number.isFinite(size) && size > maxBytes) {
      res.body?.cancel().catch(() => undefined);
      throw new GrafanaError('server', `${label}: response too large`);
    }
  }
  if (res.body === null) {
    return res.json();
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) {
      break;
    }
    total += chunk.value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new GrafanaError('server', `${label}: response too large`);
    }
    chunks.push(chunk.value);
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let text: string;
  try {
    text = new TextDecoder().decode(bytes);
  } catch {
    throw new GrafanaError('server', `${label}: response was not JSON`);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new GrafanaError('server', `${label}: response was not JSON`);
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function asNetworkError(error: unknown, deps: GrafanaDeps, prefix: string): GrafanaError {
  return new GrafanaError(
    'network',
    `${prefix}: ${stripUrls(redact(errorText(error), [deps.token]))}`
  );
}

function agentPath(deps: GrafanaDeps, suffix: string): string {
  return `${deps.baseUrl}/api/plugins/${encodeURIComponent(deps.pluginId)}/resources/api/agent${suffix}`;
}

function requestHeaders(deps: GrafanaDeps, accept: string): Record<string, string> {
  return {
    Authorization: `Bearer ${deps.token}`,
    Accept: accept,
  };
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const out = value.filter((item): item is string => typeof item === 'string');
  return out.length > 0 ? out : undefined;
}

function readFinalReport(data: Record<string, unknown>): FinalReport {
  const report: FinalReport = {};
  if (typeof data.summary === 'string') {
    report.summary = data.summary;
  }
  if (typeof data.verdict === 'string') {
    report.verdict = data.verdict;
  }
  if (typeof data.confidence === 'number') {
    report.confidence = data.confidence;
  }
  const evidenceIds = asStringArray(data.evidenceIds);
  if (evidenceIds !== undefined) {
    report.evidenceIds = evidenceIds;
  }
  const gaps = asStringArray(data.gaps);
  if (gaps !== undefined) {
    report.gaps = gaps;
  }
  const nextSteps = asStringArray(data.nextSteps);
  if (nextSteps !== undefined) {
    report.nextSteps = nextSteps;
  }
  if (Array.isArray(data.hypotheses)) {
    report.hypotheses = data.hypotheses;
  }
  return report;
}

/** Turn an `error` frame into a typed failure, keeping the server category. */
function errorFromFrame(data: Record<string, unknown>, deps: GrafanaDeps): GrafanaError {
  const status = typeof data.statusCode === 'number' ? data.statusCode : undefined;
  const message =
    typeof data.message === 'string' && data.message !== ''
      ? stripUrls(redact(data.message, [deps.token]))
      : 'the run failed';
  return new GrafanaError(
    status === undefined ? 'server' : kindForStatus(status),
    message,
    status
  );
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Settle with `work`, or reject with `RunCancelledError` as soon as the caller
 * aborts. The work is left running; the caller's `finally` drops it.
 */
function abortable<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (signal === undefined) {
    return work;
  }
  if (signal.aborted) {
    return Promise.reject(new RunCancelledError());
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      reject(new RunCancelledError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    );
  });
}

/** Wait `ms`, but reject with `RunCancelledError` the moment the signal fires. */
function abortableSleep(
  ms: number,
  signal: AbortSignal | undefined,
  sleep: (ms: number) => Promise<void>
): Promise<void> {
  return abortable(
    sleep(ms).catch(() => undefined),
    signal
  );
}

/** Start a run. The response carries the id used to read the stream. */
export async function startRun(
  deps: GrafanaDeps,
  input: { message: string; sessionId?: string }
): Promise<RunStart> {
  const fetchFn: FetchLike = deps.fetch ?? globalThis.fetch;
  const payload: Record<string, unknown> = { message: input.message };
  if (input.sessionId !== undefined && input.sessionId !== '') {
    payload.sessionId = input.sessionId;
  }
  if (deps.orgName !== undefined && deps.orgName !== '') {
    payload.orgName = deps.orgName;
  }

  let res: Response;
  try {
    res = await fetchFn(agentPath(deps, '/run'), {
      method: 'POST',
      headers: { ...requestHeaders(deps, 'application/json'), 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(Math.max(1, deps.runTimeoutSeconds) * 1000),
    });
  } catch (error) {
    throw asNetworkError(error, deps, 'start run failed');
  }

  if (!res.ok) {
    // The body is never read: it could carry the request echo or a secret.
    res.body?.cancel().catch(() => undefined);
    throw new GrafanaError(
      kindForStatus(res.status),
      `start run failed: HTTP ${res.status}`,
      res.status
    );
  }

  let parsed: unknown;
  try {
    parsed = await readJsonBounded(res, 'start run');
  } catch (error) {
    if (error instanceof GrafanaError) {
      throw error;
    }
    throw asNetworkError(error, deps, 'start run returned no JSON');
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new GrafanaError('server', 'start run returned an unexpected body');
  }
  const body = parsed as { runId?: unknown; sessionId?: unknown };
  if (typeof body.runId !== 'string' || body.runId === '') {
    throw new GrafanaError('server', 'start run returned no runId');
  }
  const start: RunStart = { runId: body.runId };
  if (typeof body.sessionId === 'string' && body.sessionId !== '') {
    start.sessionId = body.sessionId;
  }
  return start;
}

type RunState = {
  content: string;
  finalReport: FinalReport | null;
  doneCount: number | null;
  countedCalls: number;
  lastSequence: number;
  terminal: 'done' | 'error' | null;
  failure: GrafanaError | null;
};

/**
 * Read a run to its terminal frame.
 *
 * The stream may close early: the plugin closes it on a missed sequence and
 * expects a reconnect that replays the durable list. Reconnects are skipped
 * forward by `sequence`. Only `done` and `error` are terminal; an exhausted
 * reconnect budget or the overall deadline is the only failure by closure.
 */
export async function streamRun(
  deps: GrafanaDeps,
  runId: string,
  options: { onEvent?: (frame: SSEFrame) => void; signal?: AbortSignal } = {}
): Promise<StreamResult> {
  const fetchFn: FetchLike = deps.fetch ?? globalThis.fetch;
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? defaultSleep;
  const startedAt = now();
  const timeoutMs = Math.max(1, Math.round(deps.runTimeoutSeconds)) * 1000;
  const deadline = startedAt + timeoutMs;
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal =
    options.signal === undefined
      ? timeoutSignal
      : AbortSignal.any([options.signal, timeoutSignal]);

  const state: RunState = {
    content: '',
    finalReport: null,
    doneCount: null,
    countedCalls: 0,
    lastSequence: -1,
    terminal: null,
    failure: null,
  };

  /** The caller's stop, as opposed to the run deadline. */
  const userSignal = options.signal;
  const cancelled = (): boolean => userSignal?.aborted === true;
  if (cancelled()) {
    throw new RunCancelledError();
  }

  const handleFrame = (frame: SSEFrame): void => {
    if (typeof frame.sequence === 'number') {
      if (frame.sequence <= state.lastSequence) {
        return; // replay of an event already applied
      }
      state.lastSequence = frame.sequence;
    }
    options.onEvent?.(frame);
    switch (frame.type) {
      case 'content': {
        const piece = frame.data.content;
        if (typeof piece === 'string') {
          state.content += piece;
        }
        return;
      }
      case 'final_report':
        state.finalReport = readFinalReport(frame.data);
        return;
      case 'tool_call_result':
        state.countedCalls += 1;
        return;
      case 'done': {
        state.terminal = 'done';
        const count = frame.data.toolCallCount;
        if (typeof count === 'number' && Number.isFinite(count)) {
          state.doneCount = count;
        }
        return;
      }
      case 'error':
        state.terminal = 'error';
        state.failure = errorFromFrame(frame.data, deps);
        return;
      default:
        return; // run_started, evidence, stall, approval_* and friends
    }
  };

  const readOnce = async (): Promise<void> => {
    let res: Response;
    try {
      res = await abortable(
        fetchFn(agentPath(deps, `/runs/${encodeURIComponent(runId)}/events`), {
          method: 'GET',
          headers: requestHeaders(deps, 'text/event-stream'),
          signal,
        }),
        userSignal
      );
    } catch (error) {
      if (error instanceof RunCancelledError) {
        throw error;
      }
      throw asNetworkError(error, deps, 'open run stream failed');
    }

    if (!res.ok) {
      // A restarting or rate-limited Grafana is transient: let the reconnect
      // loop count this attempt and back off. 401/403/404 stay terminal.
      if (res.status === 429 || res.status >= 500) {
        res.body?.cancel().catch(() => undefined);
        return;
      }
      throw new GrafanaError(
        kindForStatus(res.status),
        `open run stream failed: HTTP ${res.status}`,
        res.status
      );
    }
    if (res.body === null) {
      throw new GrafanaError('network', 'run stream had no body');
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    const parser = createSSEParser(handleFrame);
    try {
      for (;;) {
        const chunk = await abortable(reader.read(), userSignal);
        if (chunk.done) {
          parser.feed(decoder.decode());
          parser.end();
          break;
        }
        parser.feed(decoder.decode(chunk.value, { stream: true }));
        if (state.terminal !== null) {
          break;
        }
      }
    } catch (error) {
      if (error instanceof RunCancelledError || error instanceof GrafanaError) {
        throw error;
      }
      if (cancelled()) {
        throw new RunCancelledError();
      }
      throw asNetworkError(error, deps, 'run stream failed');
    } finally {
      reader.cancel().catch(() => undefined);
    }
  };

  let reconnects = 0;
  for (;;) {
    await readOnce();

    if (state.terminal === 'done') {
      return {
        content: state.content,
        finalReport: state.finalReport,
        toolCallCount: state.doneCount ?? state.countedCalls,
        elapsedMs: now() - startedAt,
      };
    }
    if (state.terminal === 'error' && state.failure !== null) {
      throw state.failure;
    }

    // Clean close without a terminal frame: replay the durable list.
    if (reconnects >= MAX_RECONNECTS || now() >= deadline) {
      throw new GrafanaError(
        'network',
        'run stream closed before a terminal event and no reconnect attempt remains'
      );
    }
    const backoff = Math.min(FIRST_BACKOFF_MS * 2 ** reconnects, MAX_BACKOFF_MS);
    reconnects += 1;
    await abortableSleep(backoff, userSignal, sleep);
    if (cancelled()) {
      throw new RunCancelledError();
    }
    if (signal.aborted) {
      throw new GrafanaError('network', 'run stream aborted while waiting to reconnect');
    }
  }
}

/**
 * Ask the plugin to stop a run.
 *
 * `409` means the run already ended, which is the outcome the caller wanted, so
 * it resolves. Any other status is a real failure. The body is never read: it
 * could carry the request echo.
 */
export async function cancelRun(deps: GrafanaDeps, runId: string): Promise<void> {
  const fetchFn: FetchLike = deps.fetch ?? globalThis.fetch;
  let res: Response;
  try {
    res = await fetchFn(agentPath(deps, `/runs/${encodeURIComponent(runId)}/cancel`), {
      method: 'POST',
      headers: requestHeaders(deps, 'application/json'),
      signal: AbortSignal.timeout(Math.max(1, deps.runTimeoutSeconds) * 1000),
    });
  } catch (error) {
    throw asNetworkError(error, deps, 'cancel run failed');
  }

  if (res.status === 200 || res.status === 409) {
    return;
  }
  throw new GrafanaError(
    kindForStatus(res.status),
    `cancel run failed: HTTP ${res.status}`,
    res.status
  );
}
