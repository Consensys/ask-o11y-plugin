/**
 * One lane per Slack thread: at most one running question, the rest queued.
 *
 * Slack delivers events concurrently, so two mentions in one thread can arrive
 * before the first answer exists. This registry is the single source of truth
 * for that ordering: a lane runs one question, keeps a FIFO for the rest, and
 * owns the abort controller of the running one.
 *
 * Every mutation re-reads the lane and checks the question `ts`, so a late
 * event cannot advance the queue twice. Repeated delivery of one mention is
 * dropped earlier: `submit` remembers the last 500 `${channel}:${ts}` keys.
 */
import {
  ANSWERED,
  CANCELLED,
  FAILED,
  QUEUE_OVERFLOW,
  RUNNING,
  queueGlyph,
} from './reactions.ts';

/** At most this many waiting questions per thread, and in total. */
export const MAX_PENDING_PER_LANE = 5;
export const MAX_PENDING_TOTAL = 50;

/** Recent question keys kept for duplicate detection, oldest evicted first. */
const RECENT_QUESTIONS_MAX = 500;

/** Thread identity: a channel plus the thread root `ts`. */
export function laneKey(channel: string, rootTs: string): string {
  return `${channel}:${rootTs}`;
}

export type RunOutcome = 'answered' | 'failed' | 'cancelled';
export type CancelScope = 'running' | 'queued' | 'none';

/** Handed to the executor: the bridge aborts this to stop a run. */
export type RunContext = { signal: AbortSignal };

/** Called once when the lane is free. Must not reject; a rejection is dropped. */
export type RunExecutor = (context: RunContext) => Promise<void> | void;

/** Applies one reaction. Fire-and-forget: the registry never awaits it. */
export type GlyphSink = (args: { channel: string; ts: string; glyph: string }) => void;

export type SubmitArgs = {
  channel: string;
  rootTs: string;
  /** The mention `ts`: the message that carries the reaction. */
  questionTs: string;
  question: string;
  run: RunExecutor;
};

export type FoundQuestion = {
  lane: string;
  channel: string;
  rootTs: string;
  scope: 'running' | 'queued';
  /** Set only while the running question has a run id from the plugin. */
  runId: string | null;
};

type QueueEntry = { questionTs: string; question: string; run: RunExecutor };

type Lane = {
  channel: string;
  rootTs: string;
  /** The question that has the lane now. */
  questionTs: string;
  glyph: string;
  cancel: AbortController | null;
  phase: 'queued' | 'running';
  queued: QueueEntry[];
  runId: string | null;
};

const OUTCOME_GLYPH: Record<RunOutcome, string> = {
  answered: ANSWERED,
  failed: FAILED,
  cancelled: CANCELLED,
};

export class RunRegistry {
  private readonly lanes = new Map<string, Lane>();
  private readonly sink: GlyphSink;
  /** Waiting questions across every lane; running ones do not count. */
  private pendingTotal = 0;
  /** Recent `${channel}:${questionTs}` keys, in arrival order. */
  private readonly recent = new Set<string>();

  constructor(sink: GlyphSink = () => undefined) {
    this.sink = sink;
  }

  /**
   * Start the question, or queue it behind the running one.
   *
   * A repeated `${channel}:${questionTs}` is a Slack redelivery, so it is
   * dropped: no run, no reaction and no repaint.
   *
   * @returns the glyph the question carries now, or null when it is a duplicate
   */
  submit(args: SubmitArgs): string | null {
    const key = laneKey(args.channel, args.rootTs);
    const questionKey = `${args.channel}:${args.questionTs}`;
    if (this.recent.has(questionKey)) {
      return null;
    }
    this.remember(questionKey);

    const lane = this.lanes.get(key);

    if (lane !== undefined) {
      if (lane.queued.length >= MAX_PENDING_PER_LANE || this.pendingTotal >= MAX_PENDING_TOTAL) {
        // Full: paint the overflow glyph and let the caller say so once.
        this.paint(lane, args.questionTs, QUEUE_OVERFLOW);
        return QUEUE_OVERFLOW;
      }
      lane.queued.push({ questionTs: args.questionTs, question: args.question, run: args.run });
      this.pendingTotal += 1;
      const glyph = queueGlyph(lane.queued.length);
      this.paint(lane, args.questionTs, glyph);
      return glyph;
    }

    const fresh: Lane = {
      channel: args.channel,
      rootTs: args.rootTs,
      questionTs: args.questionTs,
      glyph: RUNNING,
      cancel: null,
      phase: 'queued',
      queued: [],
      runId: null,
    };
    this.lanes.set(key, fresh);
    this.start(fresh, { questionTs: args.questionTs, question: args.question, run: args.run });
    return RUNNING;
  }

  /**
   * Close the running question and start the next one, if any.
   *
   * A `questionTs` that is not the running one is ignored: a duplicate or late
   * finish must not advance the queue.
   */
  finish(lane: string, questionTs: string, outcome: RunOutcome): void {
    const state = this.lanes.get(lane);
    if (state === undefined || state.questionTs !== questionTs) {
      return;
    }
    this.paint(state, questionTs, OUTCOME_GLYPH[outcome]);
    state.cancel = null;
    state.runId = null;
    this.next(state);
  }

  /**
   * Stop a question.
   *
   * Running: abort its controller, so the stream throws. Queued: drop it, so
   * the executor never runs.
   */
  cancel(lane: string, questionTs: string): CancelScope {
    const state = this.lanes.get(lane);
    if (state === undefined) {
      return 'none';
    }

    if (state.questionTs === questionTs && state.phase === 'running') {
      const controller = state.cancel;
      state.cancel = null;
      controller?.abort();
      return 'running';
    }

    const index = state.queued.findIndex((entry) => entry.questionTs === questionTs);
    if (index < 0) {
      return 'none';
    }
    state.queued.splice(index, 1);
    this.pendingTotal -= 1;
    this.paint(state, questionTs, CANCELLED);
    this.repaintQueue(state);
    return 'queued';
  }

  /** Remember the plugin run id, so a cancel can POST it. */
  trackRun(lane: string, questionTs: string, runId: string): void {
    const state = this.lanes.get(lane);
    if (state !== undefined && state.questionTs === questionTs) {
      state.runId = runId;
    }
  }

  /** Find a question by its message, across every lane in this channel. */
  find(channel: string, questionTs: string): FoundQuestion | null {
    for (const [lane, state] of this.lanes) {
      if (state.channel !== channel) {
        continue;
      }
      if (state.questionTs === questionTs) {
        return {
          lane,
          channel,
          rootTs: state.rootTs,
          scope: 'running',
          runId: state.runId,
        };
      }
      if (state.queued.some((entry) => entry.questionTs === questionTs)) {
        return { lane, channel, rootTs: state.rootTs, scope: 'queued', runId: null };
      }
    }
    return null;
  }

  isRunning(lane: string): boolean {
    return this.lanes.get(lane)?.phase === 'running';
  }

  /** Queued questions behind the running one, in FIFO order. */
  queueLength(lane: string): number {
    return this.lanes.get(lane)?.queued.length ?? 0;
  }

  /** The glyph the registry believes a message carries, for tests. */
  glyphOf(lane: string, questionTs: string): string | undefined {
    const state = this.lanes.get(lane);
    if (state === undefined) {
      return undefined;
    }
    if (state.questionTs === questionTs) {
      return state.glyph;
    }
    return undefined;
  }

  private paint(state: Lane, ts: string, glyph: string): void {
    if (state.questionTs === ts) {
      state.glyph = glyph;
    }
    this.sink({ channel: state.channel, ts, glyph });
  }

  private repaintQueue(state: Lane): void {
    state.queued.forEach((entry, index) => {
      this.paint(state, entry.questionTs, queueGlyph(index + 1));
    });
  }

  private next(state: Lane): void {
    const following = state.queued.shift();
    if (following !== undefined) {
      this.pendingTotal -= 1;
    }
    if (following === undefined) {
      state.questionTs = '';
      state.phase = 'queued';
      this.lanes.delete(laneKey(state.channel, state.rootTs));
      return;
    }
    this.repaintQueue(state);
    this.start(state, following);
  }

  /** Remember a question key, evicting the oldest past the bound. */
  private remember(questionKey: string): void {
    this.recent.add(questionKey);
    while (this.recent.size > RECENT_QUESTIONS_MAX) {
      const oldest = this.recent.keys().next();
      if (oldest.done === true) {
        return;
      }
      this.recent.delete(oldest.value);
    }
  }

  /**
   * Take the lane and call the executor.
   *
   * Synchronous on purpose: a test can observe the start right after `submit`.
   * A synchronous executor may re-enter this registry; every entry point
   * re-reads the lane, so that is safe.
   */
  private start(state: Lane, entry: QueueEntry): void {
    const controller = new AbortController();
    state.questionTs = entry.questionTs;
    state.phase = 'running';
    state.cancel = controller;
    state.runId = null;
    this.paint(state, entry.questionTs, RUNNING);
    try {
      const running = entry.run({ signal: controller.signal });
      void Promise.resolve(running).catch(() => undefined);
    } catch {
      // An executor that throws synchronously still ends via `finish`; a
      // dropped error is better than a crashed event handler.
    }
  }
}
