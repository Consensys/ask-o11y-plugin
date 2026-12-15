/**
 * Reaction glyphs: the per-question progress indicator in a Slack thread.
 *
 * A mention gets one reaction, replaced as the question moves through the
 * queue: a position glyph while it waits, the hourglass while it runs, and one
 * terminal glyph. A reaction is decoration: no failure here may fail a run.
 */

/** Queue positions 1..5, then a single overflow glyph. */
export const QUEUE_GLYPHS: readonly string[] = ['one', 'two', 'three', 'four', 'five'];
export const QUEUE_OVERFLOW = 'timer_clock';

export const RUNNING = 'hourglass_flowing_sand';
export const ANSWERED = 'white_check_mark';
export const FAILED = 'x';
export const CANCELLED = 'no_entry_sign';

/** Reactions a user may add to a question to stop it. */
export const CANCEL_GLYPHS: ReadonlySet<string> = new Set([
  'x',
  'heavy_multiplication_x',
  'stop_sign',
  'octagonal_sign',
]);

/** The glyph for a 1-based queue position, with one glyph past the fifth. */
export function queueGlyph(position: number): string {
  if (!Number.isFinite(position)) {
    return QUEUE_OVERFLOW;
  }
  const index = Math.max(1, Math.floor(position)) - 1;
  return QUEUE_GLYPHS[index] ?? QUEUE_OVERFLOW;
}

export type ReactionArgs = { channel: string; timestamp: string; name: string };

/**
 * Minimal reaction surface, so a test needs no network.
 *
 * Mirrors the `ChatSurface` idea in `index.ts`: only the two calls used here,
 * typed away from the WebClient's wider argument bags.
 */
export type ReactionsApi = {
  add(args: ReactionArgs): Promise<unknown>;
  remove(args: ReactionArgs): Promise<unknown>;
};

/** Slack answers a duplicate with these codes; neither is a failure. */
const TOLERATED_REMOVE = new Set(['no_reaction', 'message_not_found']);
const TOLERATED_ADD = new Set(['already_reacted', 'message_not_found']);

/** The Slack error code, if the rejection carries one. */
function slackCode(error: unknown): string {
  const data = (error as { data?: { error?: unknown } } | null)?.data;
  if (data !== undefined && typeof data.error === 'string') {
    return data.error;
  }
  return '';
}

/** One line, no body and no stack: a Slack error code is enough to debug. */
function defaultReport(line: string): void {
  process.stderr.write(`${new Date().toISOString()} ${line.replace(/\r?\n|\r/g, ' ')}\n`);
}

/** Last glyph applied per message, so the next set can remove it first. */
const applied = new Map<string, string>();

/** Keep the most recent replacements only; older keys cannot be reacted to. */
const APPLIED_MAX = 500;

/** One promise chain per message, so overlapping calls cannot interleave. */
const chains = new Map<string, Promise<void>>();

/** The replace itself, after the previous glyph is read under the chain. */
async function applyReaction(
  api: ReactionsApi,
  channel: string,
  ts: string,
  glyph: string,
  report: (line: string) => void
): Promise<void> {
  const key = `${channel}:${ts}`;
  const previous = applied.get(key);
  const target = { channel, timestamp: ts, name: glyph };

  if (previous !== undefined && previous !== glyph) {
    try {
      await api.remove({ channel, timestamp: ts, name: previous });
    } catch (error) {
      const code = slackCode(error);
      if (!TOLERATED_REMOVE.has(code)) {
        report(`[reaction] remove ${previous} failed${code === '' ? '' : ` (${code})`}`);
      }
    }
  }

  try {
    await api.add(target);
  } catch (error) {
    const code = slackCode(error);
    if (!TOLERATED_ADD.has(code)) {
      report(`[reaction] add ${glyph} failed${code === '' ? '' : ` (${code})`}`);
    }
  }

  // Re-insert so Map order stays recency order, then evict the oldest.
  applied.delete(key);
  applied.set(key, glyph);
  while (applied.size > APPLIED_MAX) {
    const oldest = applied.keys().next();
    if (oldest.done === true) {
      break;
    }
    applied.delete(oldest.value);
  }
}

/**
 * Replace the reaction on one message.
 *
 * Calls for one message run one after another: the second sees the glyph the
 * first applied, so it removes that one and never double-removes a glyph.
 * Removes the previous glyph, then adds the new one. Tolerated Slack answers
 * are ignored; anything else is reported once and dropped. Never rejects and
 * never throws, so a caller can fire it without awaiting.
 */
export function setReaction(
  api: ReactionsApi,
  channel: string,
  ts: string,
  glyph: string,
  report: (line: string) => void = defaultReport
): Promise<void> {
  const key = `${channel}:${ts}`;
  const previous = chains.get(key) ?? Promise.resolve();
  const next = previous.then(
    () => applyReaction(api, channel, ts, glyph, report),
    () => applyReaction(api, channel, ts, glyph, report)
  );
  chains.set(key, next);
  const forget = (): void => {
    if (chains.get(key) === next) {
      chains.delete(key);
    }
  };
  void next.then(forget, forget);
  return next;
}
