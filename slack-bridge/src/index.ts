/**
 * Ask O11y Slack bridge — Socket Mode.
 *
 * An `@Ask O11y` mention answers in its thread: the bridge starts an agent
 * run over HTTP, reads its event stream, and replaces a placeholder with the
 * answer. The Socket Mode envelope is acknowledged as soon as the placeholder
 * exists; the run itself is a detached task.
 */
import { App, LogLevel as BoltLogLevel } from '@slack/bolt';
import { WebClient } from '@slack/web-api';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { loadConfig, type LogLevel, type SlackBridgeConfig } from './config.ts';
import { startHealthServer, type HealthServer } from './health.ts';
import {
  GrafanaError,
  RunCancelledError,
  cancelRun,
  redact,
  startRun,
  streamRun,
  type FetchLike,
  type FinalReport,
  type StreamResult,
} from './grafana.ts';
import { splitSlackMessage, toSlackMarkdown } from './format.ts';
import {
  CANCEL_GLYPHS,
  QUEUE_OVERFLOW,
  setReaction,
  type ReactionArgs,
  type ReactionsApi,
} from './reactions.ts';
import { RunRegistry, laneKey, type GlyphSink, type RunOutcome } from './runs.ts';
import { SessionStore } from './sessions.ts';
import { isShareCommand, shareSession, type ShareDeps, type ShareResult } from './share.ts';

/** Bolt types `logLevel` as a string enum; map our union onto it, no cast. */
const BOLT_LOG_LEVEL: Record<LogLevel, BoltLogLevel> = {
  debug: BoltLogLevel.DEBUG,
  info: BoltLogLevel.INFO,
  warn: BoltLogLevel.WARN,
  error: BoltLogLevel.ERROR,
};

/** Posted immediately, then replaced by `chat.update`. */
export const PLACEHOLDER = '_:hourglass_flowing_sand: Looking into that…_';

export const EMPTY_QUESTION = 'Ask me a question and I will investigate it.';

/** One fixed line per failure kind. Never a body, a token or a stack trace. */
export const AUTH_LINE = '_I could not authenticate to Grafana. Check the bridge token._';
export const RATE_LIMIT_LINE = '_Grafana is rate limiting me. Try again in a minute._';
export const UNFINISHED_LINE = '_The investigation did not finish. Try again._';
export const BROKEN_LINE = '_Something broke on my side and I could not finish that._';
export const STOPPED_LINE = '_:no_entry_sign: Stopped._';
export const OVERFLOW_LINE = '_I have too much queued in this thread. Try again when it clears._';

/** Slack's message limit is 4000; keep a margin for the update call. */
export const MESSAGE_LIMIT = 3900;

/** Minimal chat surface, so a test can observe posts without a network. */
export type ChatSurface = {
  post(args: { channel: string; thread_ts?: string; text: string }): Promise<{ ts?: string }>;
  update(args: { channel: string; ts: string; text: string }): Promise<unknown>;
};

export type BridgeLogger = {
  error(line: string): void;
  /** The info channel. Optional so a narrow test double can omit it. */
  info?(line: string): void;
};

export type BridgeDeps = {
  config: SlackBridgeConfig;
  chat: ChatSurface;
  sessions: SessionStore;
  logger: BridgeLogger;
  fetch?: FetchLike;
  /** Reaction surface. Absent in a test that does not observe progress. */
  reactions?: ReactionsApi;
  /** Shared lanes. Absent means a throwaway registry: no serialisation. */
  registry?: RunRegistry;
  /** The bot's own user id, so it ignores its own cancel-shaped reactions. */
  botUserId?: string;
  /** The workspace id from `auth.test`, to reject shared-channel outsiders. */
  teamId?: string;
};

export type MentionEvent = {
  channel: string;
  ts: string;
  text: string;
  threadTs?: string;
};

/** What `auth.test` tells us: who we are, and which workspace we serve. */
export type BotIdentity = { userId: string; teamId: string };

/** `auth.test` preflight: fail fast with a fixable message, not a socket error. */
export async function assertBotTokenWorks(token: string): Promise<BotIdentity> {
  const client = new WebClient(token);
  try {
    const res = await client.auth.test({});
    if (!res.ok) {
      throw new Error(res.error ?? 'not_ok');
    }
    return {
      userId: typeof res.user_id === 'string' ? res.user_id : '',
      teamId: typeof res.team_id === 'string' ? res.team_id : '',
    };
  } catch (e) {
    const err = e as { data?: { error?: string }; message?: string };
    const slackErr = err.data?.error;
    throw new Error(
      `Slack rejected SLACK_BOT_TOKEN (${slackErr ?? err.message ?? 'unknown'}). ` +
        'Copy a fresh Bot User OAuth Token from api.slack.com -> your app -> OAuth & Permissions (xoxb-). ' +
        'Reinstall the app after every scope change: the token changes each time.'
    );
  }
}

/** Order matters: a line below the configured level is dropped. */
const LOG_RANK: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };

/** Write one timestamped line, unless it is below the configured level. */
export function log(configured: LogLevel, line: string, level: LogLevel = 'info'): void {
  if (LOG_RANK[level] < LOG_RANK[configured]) {
    return;
  }
  process.stdout.write(`${new Date().toISOString()} ${line}\n`);
}

/** `<len=N hash=abcdef>`: correlate two lines without logging the text. */
export function describeText(text: string): string {
  const hash = createHash('sha256').update(text).digest('hex').slice(0, 6);
  return `len=${String(text.length)} hash=${hash}`;
}

function stderrLogger(): BridgeLogger {
  return {
    error(line: string): void {
      const oneLine = line.replace(/\r?\n|\r/g, ' ');
      process.stderr.write(`${new Date().toISOString()} ${oneLine}\n`);
    },
    info(line: string): void {
      const oneLine = line.replace(/\r?\n|\r/g, ' ');
      process.stdout.write(`${new Date().toISOString()} ${oneLine}\n`);
    },
  };
}

/** Wrap the WebClient chat namespace in the narrow surface used here. */
function chatSurface(client: WebClient): ChatSurface {
  return {
    async post(args) {
      const res = await client.chat.postMessage(args);
      return { ts: res.ts };
    },
    update(args) {
      return client.chat.update(args);
    },
  };
}

/** Wrap the WebClient reactions namespace, matching `ReactionsApi`. */
function reactionSurface(client: WebClient): ReactionsApi {
  return {
    add(args: ReactionArgs) {
      return client.reactions.add(args);
    },
    remove(args: ReactionArgs) {
      return client.reactions.remove(args);
    },
  };
}

/** Progress reactions are best effort and never awaited by the registry. */
function glyphSink(deps: BridgeDeps): GlyphSink {
  return (args) => {
    const api = deps.reactions;
    if (api === undefined) {
      return;
    }
    void setReaction(api, args.channel, args.ts, args.glyph);
  };
}

/** Remove `<@U123>` mentions (with an optional label) and collapse spaces. */
export function stripMention(text: string): string {
  return text
    .replace(/<@[A-Z0-9]+(?:\|[^>]*)?>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The Slack line for a failure.
 *
 * `auth` and `rate_limit` have their own causes. `network` means the run did
 * not finish. A rejected request or a server fault is our side of the wire.
 */
export function failureLine(error: unknown): string {
  if (error instanceof GrafanaError) {
    if (error.kind === 'auth') {
      return AUTH_LINE;
    }
    if (error.kind === 'rate_limit') {
      return RATE_LIMIT_LINE;
    }
    if (error.kind === 'network') {
      return UNFINISHED_LINE;
    }
  }
  return BROKEN_LINE;
}

function reportFallback(report: FinalReport | null): string {
  if (report === null) {
    return '';
  }
  const parts: string[] = [];
  const summary = (report.summary ?? '').trim();
  if (summary !== '') {
    parts.push(summary);
  }
  if (report.nextSteps !== undefined && report.nextSteps.length > 0) {
    parts.push(report.nextSteps.map((step) => `• ${step}`).join('\n'));
  }
  if (report.gaps !== undefined && report.gaps.length > 0) {
    parts.push(`_Gaps:_\n${report.gaps.map((gap) => `• ${gap}`).join('\n')}`);
  }
  return parts.join('\n\n');
}

/** Streamed content, else the structured report, plus a small cost footer. */
export function buildAnswer(result: StreamResult): string {
  const body = result.content.trim() === '' ? reportFallback(result.finalReport) : result.content.trim();
  if (body === '') {
    return UNFINISHED_LINE;
  }
  const seconds = Math.max(0, Math.round(result.elapsedMs / 1000));
  return `${toSlackMarkdown(body)}\n\n_${String(result.toolCallCount)} checks · ${String(seconds)}s_`;
}

function grafanaDeps(deps: BridgeDeps): {
  baseUrl: string;
  token: string;
  pluginId: string;
  orgName: string;
  runTimeoutSeconds: number;
  fetch?: FetchLike;
} {
  const out: {
    baseUrl: string;
    token: string;
    pluginId: string;
    orgName: string;
    runTimeoutSeconds: number;
    fetch?: FetchLike;
  } = {
    baseUrl: deps.config.grafanaUrl,
    token: deps.config.grafanaToken,
    pluginId: deps.config.pluginId,
    orgName: deps.config.orgName,
    runTimeoutSeconds: deps.config.runTimeoutSeconds,
  };
  if (deps.fetch !== undefined) {
    out.fetch = deps.fetch;
  }
  return out;
}

/** An aborted signal is false at each earlier check, so read it through a call. */
function isAborted(signal: AbortSignal | undefined): boolean {
  return signal !== undefined && signal.aborted;
}

export type RunAnswerArgs = {
  channel: string;
  rootTs: string;
  /** An existing placeholder to replace. Absent: one is posted when the run starts. */
  placeholderTs?: string;
  question: string;
  /** Aborted by the registry to stop the run. */
  signal?: AbortSignal;
  /** Called once with the plugin run id, so a cancel can reach the server. */
  onStarted?: (runId: string) => void;
};

/**
 * Run the investigation and fill in the placeholder.
 *
 * Never rejects: every failure becomes one fixed Slack line, and the detail
 * goes to the log with the token redacted. A partial stream is never posted,
 * and an aborted run posts the stopped line instead of an answer.
 */
export async function runAnswer(deps: BridgeDeps, args: RunAnswerArgs): Promise<RunOutcome> {
  const channel = args.channel;
  let placeholderTs: string | undefined = args.placeholderTs;
  /** True once the placeholder carries an answer chunk. */
  let shown = false;

  const update = async (text: string): Promise<void> => {
    const ts = placeholderTs;
    if (ts === undefined) {
      return;
    }
    await deps.chat.update({ channel, ts, text });
  };

  try {
    if (placeholderTs === undefined) {
      // Posted here, not at mention time: a queued question must not look busy.
      const placeholder = await deps.chat.post({
        channel,
        thread_ts: args.rootTs,
        text: PLACEHOLDER,
      });
      if (placeholder.ts === undefined || placeholder.ts === '') {
        deps.logger.error('[run] Slack returned no ts for the placeholder; nothing to replace');
        return 'failed';
      }
      placeholderTs = placeholder.ts;
    }

    if (isAborted(args.signal)) {
      return 'cancelled';
    }

    const prior = deps.sessions.get(channel, args.rootTs);
    const continued = prior !== undefined;
    // The plugin drops idle sessions: a 404 on a continuation means the
    // thread's conversation is gone, not that the question cannot be answered.
    let start;
    try {
      start = await startRun(
        grafanaDeps(deps),
        prior === undefined ? { message: args.question } : { message: args.question, sessionId: prior }
      );
    } catch (startError) {
      const recoverable =
        continued && startError instanceof GrafanaError && startError.status === 404;
      if (!recoverable || isAborted(args.signal)) {
        throw startError;
      }
      deps.logger.info?.(
        `[run] session gone, starting a new one channel=${channel} ts=${args.rootTs}`
      );
      deps.sessions.delete(channel, args.rootTs);
      start = await startRun(grafanaDeps(deps), { message: args.question });
    }
    if (start.sessionId !== undefined) {
      deps.sessions.set(channel, args.rootTs, start.sessionId);
      deps.sessions.prune();
    }
    // The id must reach the lane before the signal is read: a cancel that
    // arrives during `startRun` then has a run to POST.
    args.onStarted?.(start.runId);

    if (isAborted(args.signal)) {
      // The user stopped while the request was in flight: stop the plugin too.
      try {
        await cancelRun(grafanaDeps(deps), start.runId);
        deps.logger.info?.(`[run] cancel after early stop runId=${start.runId} status=200`);
      } catch (cancelError) {
        const status =
          cancelError instanceof GrafanaError && cancelError.status !== undefined
            ? String(cancelError.status)
            : 'none';
        deps.logger.error(`[run] cancel after early stop failed status=${status}`);
      }
      return 'cancelled';
    }

    const result = await streamRun(
      grafanaDeps(deps),
      start.runId,
      args.signal === undefined ? {} : { signal: args.signal }
    );

    // A stop wins even when the terminal frame arrived first: no partial answer.
    if (isAborted(args.signal)) {
      await update(STOPPED_LINE);
      return 'cancelled';
    }

    const chunks = splitSlackMessage(buildAnswer(result), MESSAGE_LIMIT);
    const first = chunks[0];
    if (first === undefined) {
      await update(UNFINISHED_LINE);
      return 'failed';
    }
    await update(first);
    shown = true;
    for (const chunk of chunks.slice(1)) {
      try {
        await deps.chat.post({ channel, thread_ts: args.rootTs, text: chunk });
      } catch (postError) {
        // Chunk 1 already owns the placeholder: keep it and stop posting.
        logDetail(deps, '[run] continuation post failed:', postError);
        break;
      }
    }
    return 'answered';
  } catch (e) {
    if (e instanceof RunCancelledError || isAborted(args.signal)) {
      try {
        await update(STOPPED_LINE);
      } catch (updateError) {
        const updateDetail = updateError instanceof Error ? updateError.message : String(updateError);
        deps.logger.error(
          `[run] replaced placeholder failed: ${redact(updateDetail, [deps.config.grafanaToken])}`
        );
      }
      return 'cancelled';
    }

    const detail = e instanceof Error ? e.message : String(e);
    deps.logger.error(`[run] ${redact(detail, [deps.config.grafanaToken])}`);
    if (!shown) {
      try {
        await update(failureLine(e));
      } catch (updateError) {
        const updateDetail = updateError instanceof Error ? updateError.message : String(updateError);
        deps.logger.error(
          `[run] replaced placeholder failed: ${redact(updateDetail, [deps.config.grafanaToken])}`
        );
      }
    }
    return 'failed';
  }
}

/** The thread has no conversation yet, so there is nothing to freeze. */
export const SHARE_NO_SESSION = '_Ask me something in this thread first, then I can share it._';
export const SHARE_FAILED_LINE = '_I could not create a share link._';

/** `ShareDeps` from the bridge config, so a test can inject a fetch. */
function shareDeps(deps: BridgeDeps): ShareDeps {
  const out: ShareDeps = {
    baseUrl: deps.config.grafanaUrl,
    token: deps.config.grafanaToken,
    pluginId: deps.config.pluginId,
  };
  // Only the human-facing link uses the public address; reads and posts above
  // keep the reachable one.
  if (deps.config.grafanaPublicUrl !== undefined) {
    out.publicUrl = deps.config.grafanaPublicUrl;
  }
  if (deps.fetch !== undefined) {
    out.fetch = deps.fetch;
  }
  return out;
}

/** The link plus the snapshot caveat, on its own line. */
export function shareLines(share: ShareResult): string {
  return (
    `Here is a snapshot of this conversation: <${share.url}|Open it in Grafana>\n` +
    '_It is a snapshot — later questions do not appear in it._'
  );
}

/**
 * The line for a failed share.
 *
 * Only the two causes the reader can act on get their own words; everything
 * else is one line, because the detail stays in the log.
 */
export function shareFailureLine(error: unknown): string {
  if (error instanceof Error && error instanceof GrafanaError) {
    if (error.kind === 'auth') {
      return AUTH_LINE;
    }
    if (error.kind === 'rate_limit') {
      return RATE_LIMIT_LINE;
    }
  }
  return SHARE_FAILED_LINE;
}

/**
 * Answer a share command with a link to this thread's conversation.
 *
 * Never rejects and never starts a run: a share is only ever an explicit ask.
 * The session is read first, so a thread with no answer yet says so instead of
 * creating an empty share.
 */
export async function shareAnswer(
  deps: BridgeDeps,
  thread: { channel: string; rootTs: string }
): Promise<void> {
  try {
    const sessionId = deps.sessions.get(thread.channel, thread.rootTs);
    if (sessionId === undefined) {
      await deps.chat.post({
        channel: thread.channel,
        thread_ts: thread.rootTs,
        text: SHARE_NO_SESSION,
      });
      return;
    }

    let share: ShareResult;
    try {
      share = await shareSession(shareDeps(deps), sessionId);
    } catch (e) {
      // Status and kind only: never the body, never the token.
      if (e instanceof GrafanaError) {
        const status = e.status === undefined ? 'none' : String(e.status);
        deps.logger.error(`[share] kind=${e.kind} status=${status}`);
      } else {
        deps.logger.error('[share] kind=error status=none');
      }
      await deps.chat.post({
        channel: thread.channel,
        thread_ts: thread.rootTs,
        text: shareFailureLine(e),
      });
      return;
    }

    await deps.chat.post({
      channel: thread.channel,
      thread_ts: thread.rootTs,
      text: shareLines(share),
    });
  } catch (e) {
    logDetail(deps, '[share] post failed:', e);
  }
}

/**
 * Hand the question to its lane.
 *
 * The placeholder is posted by `runAnswer` when the lane starts, and progress
 * reactions come from the registry, so a queued mention shows its position and
 * nothing else.
 */
export async function handleMention(deps: BridgeDeps, event: MentionEvent): Promise<void> {
  const rootTs = event.threadTs ?? event.ts;
  const question = stripMention(event.text);
  if (question === '') {
    await deps.chat.post({ channel: event.channel, thread_ts: rootTs, text: EMPTY_QUESTION });
    return;
  }

  // A share command is not a question: answer it here, and start no run.
  if (isShareCommand(question)) {
    await shareAnswer(deps, { channel: event.channel, rootTs });
    return;
  }

  // Without a shared registry every mention runs alone: serialisation is opt-in
  // and `registerHandlers` always shares one.
  const registry = deps.registry ?? new RunRegistry(glyphSink(deps));
  const lane = laneKey(event.channel, rootTs);
  const glyph = registry.submit({
    channel: event.channel,
    rootTs,
    questionTs: event.ts,
    question,
    run: async (context) => {
      const outcome = await runAnswer(deps, {
        channel: event.channel,
        rootTs,
        question,
        signal: context.signal,
        onStarted: (runId) => {
          deps.logger.info?.(`[run] started runId=${runId} channel=${event.channel} ts=${event.ts}`);
          registry.trackRun(lane, event.ts, runId);
        },
      });
      registry.finish(lane, event.ts, outcome);
    },
  });

  if (glyph === QUEUE_OVERFLOW) {
    try {
      await deps.chat.post({ channel: event.channel, thread_ts: rootTs, text: OVERFLOW_LINE });
    } catch (e) {
      logDetail(deps, '[mention] overflow line failed:', e);
    }
  }
}

/** Log a redacted one-line detail, never a token and never a body. */
function logDetail(deps: BridgeDeps, prefix: string, error: unknown): void {
  const detail = error instanceof Error ? error.message : String(error);
  deps.logger.error(`${prefix} ${redact(detail, [deps.config.grafanaToken])}`);
}

/**
 * Stop a question the user retracted.
 *
 * Running: POST the plugin cancel, then abort the stream. Queued: drop it from
 * the FIFO and say so, because it never had a placeholder. An unknown message
 * is ignored: a reaction on any other message is not ours.
 */
async function cancelQuestion(
  deps: BridgeDeps,
  subject: { channel: string; questionTs: string }
): Promise<void> {
  const registry = deps.registry;
  if (registry === undefined) {
    return;
  }
  const found = registry.find(subject.channel, subject.questionTs);
  if (found === null) {
    return;
  }

  if (found.scope === 'queued') {
    registry.cancel(found.lane, subject.questionTs);
    try {
      await deps.chat.post({
        channel: subject.channel,
        thread_ts: found.rootTs,
        text: STOPPED_LINE,
      });
    } catch (e) {
      logDetail(deps, '[cancel] stopped line failed:', e);
    }
    return;
  }

  // Server first: the worker should stop even if this process dies next.
  if (found.runId !== null) {
    try {
      await cancelRun(grafanaDeps(deps), found.runId);
    } catch (e) {
      logDetail(deps, '[cancel]', e);
    }
  }
  registry.cancel(found.lane, subject.questionTs);
}

/** Register the Slack handlers. Mentions answer; DMs are still log-only. */
export function registerHandlers(
  app: App,
  config: SlackBridgeConfig,
  botUserId = '',
  teamId = ''
): void {
  const sessions = new SessionStore();
  const logger = stderrLogger();

  // One registry for every event, so two mentions in a thread cannot both run.
  let reactions: ReactionsApi | undefined;
  const registry = new RunRegistry((args) => {
    if (reactions === undefined) {
      return;
    }
    void setReaction(reactions, args.channel, args.ts, args.glyph);
  });

  const depsFor = (client: WebClient): BridgeDeps => {
    reactions = reactionSurface(client);
    return {
      config,
      chat: chatSurface(client),
      sessions,
      logger,
      reactions,
      registry,
      botUserId,
      teamId,
    };
  };

  app.event('app_mention', async ({ event, client }) => {
    // Bot messages never run: a bot mention would answer itself, forever.
    if (event.bot_id !== undefined || event.subtype !== undefined) {
      log(config.logLevel, `[mention] ignored bot message channel=${event.channel} ts=${event.ts}`);
      return;
    }
    // A different team in this channel is a Slack Connect outsider: no reply.
    if (typeof event.team === 'string' && event.team !== '' && teamId !== '' && event.team !== teamId) {
      log(config.logLevel, `[mention] ignored external team channel=${event.channel} ts=${event.ts}`);
      return;
    }
    log(
      config.logLevel,
      `[mention] channel=${event.channel} user=${event.user} ts=${event.ts} ${describeText(event.text)}`
    );
    const deps = depsFor(client);
    try {
      await handleMention(deps, {
        channel: event.channel,
        ts: event.ts,
        text: event.text,
        threadTs: event.thread_ts,
      });
    } catch (e) {
      logDetail(deps, '[mention]', e);
    }
  });

  app.event('reaction_added', async ({ event, client }) => {
    if (event.item.type !== 'message') {
      return;
    }
    if (botUserId !== '' && event.user === botUserId) {
      return;
    }
    if (!CANCEL_GLYPHS.has(event.reaction)) {
      return;
    }
    log(config.logLevel, `[cancel] reaction=${event.reaction} item=${event.item.ts}`);
    const deps = depsFor(client);
    try {
      await cancelQuestion(deps, { channel: event.item.channel, questionTs: event.item.ts });
    } catch (e) {
      logDetail(deps, '[cancel]', e);
    }
  });

  app.message(async ({ message, client }) => {
    // A retracted question is a cancel: Slack keeps the deleted ts.
    if ('subtype' in message && message.subtype === 'message_deleted') {
      const deleted = message as { channel?: unknown; deleted_ts?: unknown };
      const channel = typeof deleted.channel === 'string' ? deleted.channel : '';
      const deletedTs = typeof deleted.deleted_ts === 'string' ? deleted.deleted_ts : '';
      if (channel !== '' && deletedTs !== '') {
        log(config.logLevel, `[delete] channel=${channel} deleted_ts=${deletedTs}`);
        const deps = depsFor(client);
        try {
          await cancelQuestion(deps, { channel, questionTs: deletedTs });
        } catch (e) {
          logDetail(deps, '[delete]', e);
        }
      }
      return;
    }

    // Only direct messages; channel chatter is not handled.
    if (!('channel_type' in message) || message.channel_type !== 'im') {
      return;
    }
    log(
      config.logLevel,
      `[dm] channel=${'channel' in message ? message.channel : '?'} user=${
        'user' in message ? message.user : '?'
      } ts=${'ts' in message ? message.ts : '?'} ${describeText(
        'text' in message && typeof message.text === 'string' ? message.text : ''
      )}`
    );
  });
}

/** The lifecycle events the installed `@slack/socket-mode` emits. */
type SocketLifecycle = {
  on(event: 'connected' | 'disconnected' | 'reconnecting', listener: () => void): unknown;
};

/** Bolt keeps its receiver private; read the socket client structurally. */
function socketLifecycle(app: App): SocketLifecycle | undefined {
  const receiver = (app as unknown as { receiver?: { client?: unknown } }).receiver;
  const client = receiver?.client;
  if (client === null || typeof client !== 'object') {
    return undefined;
  }
  const candidate = client as { on?: unknown };
  return typeof candidate.on === 'function' ? (client as SocketLifecycle) : undefined;
}

/** Flip `/readyz` with the socket, so a dropped connection stops traffic. */
function wireReadiness(app: App, health: HealthServer, level: LogLevel): void {
  const socket = socketLifecycle(app);
  if (socket === undefined) {
    log(level, '[start] socket lifecycle events unavailable; readiness follows start() only');
    return;
  }
  socket.on('connected', () => {
    health.markConnected();
  });
  socket.on('disconnected', () => {
    health.markDisconnected();
  });
  socket.on('reconnecting', () => {
    health.markDisconnected();
  });
}

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  log(config.logLevel, `[start] Ask O11y Slack bridge, health port ${String(config.healthPort)}`);

  const health: HealthServer = startHealthServer(config.healthPort);
  health.on('error', (e: Error) => {
    process.stderr.write(`[fatal] health server failed: ${e.message}\n`);
    process.exit(1);
  });

  let botUserId = '';
  let teamId = '';
  try {
    const identity = await assertBotTokenWorks(config.botToken);
    botUserId = identity.userId;
    teamId = identity.teamId;
  } catch (e) {
    health.close();
    throw e;
  }

  const app = new App({
    socketMode: true,
    appToken: config.appToken,
    token: config.botToken,
    logLevel: BOLT_LOG_LEVEL[config.logLevel],
  });
  registerHandlers(app, config, botUserId, teamId);
  wireReadiness(app, health, config.logLevel);

  await app.start();
  health.markConnected();
  log(config.logLevel, '[start] Socket Mode connected');

  let stopping = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (stopping) {
      return;
    }
    stopping = true;
    log(config.logLevel, `[stop] ${signal} received, shutting down`);
    try {
      await app.stop();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      process.stderr.write(`[stop] app.stop() failed: ${message}\n`);
    }
    health.markDisconnected();
    await new Promise<void>((resolve) => {
      health.close(() => resolve());
    });
    process.exit(0);
  };

  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
      void shutdown(signal);
    });
  }
}

/** Only start when run as the entry point, so tests can import the module. */
const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  main().catch((e: unknown) => {
    const message = e instanceof Error ? e.message : 'Ask O11y Slack bridge failed to start';
    // Single line: log collectors keep the startup cause on one entry.
    process.stderr.write(`${message.replace(/\r?\n/g, ' ')}\n`);
    process.exit(1);
  });
}
