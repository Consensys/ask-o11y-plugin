/**
 * Tests for `runs.ts` — the per-thread lane. No Slack, no network.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ANSWERED, CANCELLED, FAILED, QUEUE_OVERFLOW, RUNNING } from './reactions.ts';
import { MAX_PENDING_PER_LANE, RunRegistry, laneKey } from './runs.ts';

const LANE = laneKey('C1', '1.0');

type Painted = { ts: string; glyph: string };

function recorder(): { registry: RunRegistry; painted: Painted[] } {
  const painted: Painted[] = [];
  const registry = new RunRegistry((args) => {
    painted.push({ ts: args.ts, glyph: args.glyph });
  });
  return { registry, painted };
}

test('a question submitted to an idle lane runs immediately with the running glyph', () => {
  const { registry, painted } = recorder();
  const started: string[] = [];
  const glyph = registry.submit({
    channel: 'C1',
    rootTs: '1.0',
    questionTs: 'q1',
    question: 'one?',
    run: () => {
      started.push('q1');
    },
  });
  assert.equal(glyph, RUNNING);
  assert.deepEqual(started, ['q1']);
  assert.equal(registry.isRunning(LANE), true);
  assert.deepEqual(painted, [{ ts: 'q1', glyph: RUNNING }]);
});

test('a second question queues behind the first with the `one` glyph', () => {
  const { registry, painted } = recorder();
  const started: string[] = [];
  registry.submit({
    channel: 'C1',
    rootTs: '1.0',
    questionTs: 'q1',
    question: 'one?',
    run: () => {
      started.push('q1');
    },
  });
  const glyph = registry.submit({
    channel: 'C1',
    rootTs: '1.0',
    questionTs: 'q2',
    question: 'two?',
    run: () => {
      started.push('q2');
    },
  });
  assert.equal(glyph, 'one');
  assert.deepEqual(started, ['q1']);
  assert.equal(registry.queueLength(LANE), 1);
  assert.deepEqual(painted.at(-1), { ts: 'q2', glyph: 'one' });
});

test('finishing the running question marks it answered and starts the next one', () => {
  const { registry, painted } = recorder();
  const started: string[] = [];
  const run = (name: string) => () => {
    started.push(name);
  };
  registry.submit({ channel: 'C1', rootTs: '1.0', questionTs: 'q1', question: 'one?', run: run('q1') });
  registry.submit({ channel: 'C1', rootTs: '1.0', questionTs: 'q2', question: 'two?', run: run('q2') });

  registry.finish(LANE, 'q1', 'answered');

  assert.deepEqual(started, ['q1', 'q2']);
  assert.deepEqual(painted.slice(-2), [
    { ts: 'q1', glyph: ANSWERED },
    { ts: 'q2', glyph: RUNNING },
  ]);
  assert.equal(registry.isRunning(LANE), true);
});

test('the terminal glyph depends on the outcome', () => {
  for (const [outcome, glyph] of [
    ['answered', ANSWERED],
    ['failed', FAILED],
    ['cancelled', CANCELLED],
  ] as const) {
    const { registry, painted } = recorder();
    registry.submit({ channel: 'C1', rootTs: '1.0', questionTs: 'q1', question: 'one?', run: () => undefined });
    registry.finish(LANE, 'q1', outcome);
    assert.deepEqual(painted.at(-1), { ts: 'q1', glyph });
    assert.equal(registry.isRunning(LANE), false);
  }
});

test('cancelling the running question aborts its controller and returns `running`', () => {
  const { registry } = recorder();
  let signal: AbortSignal | undefined;
  registry.submit({
    channel: 'C1',
    rootTs: '1.0',
    questionTs: 'q1',
    question: 'one?',
    run: (context) => {
      signal = context.signal;
    },
  });
  assert.equal(signal?.aborted, false);
  assert.equal(registry.cancel(LANE, 'q1'), 'running');
  assert.equal(signal?.aborted, true);
});

test('cancelling a queued question drops it and it never runs', () => {
  const { registry, painted } = recorder();
  const started: string[] = [];
  registry.submit({
    channel: 'C1',
    rootTs: '1.0',
    questionTs: 'q1',
    question: 'one?',
    run: () => {
      started.push('q1');
    },
  });
  registry.submit({
    channel: 'C1',
    rootTs: '1.0',
    questionTs: 'q2',
    question: 'two?',
    run: () => {
      started.push('q2');
    },
  });

  assert.equal(registry.cancel(LANE, 'q2'), 'queued');
  assert.deepEqual(painted.at(-1), { ts: 'q2', glyph: CANCELLED });
  assert.equal(registry.queueLength(LANE), 0);

  registry.finish(LANE, 'q1', 'answered');
  assert.deepEqual(started, ['q1']);
  assert.equal(registry.isRunning(LANE), false);
});

test('cancelling an unknown question returns `none`', () => {
  const { registry } = recorder();
  registry.submit({ channel: 'C1', rootTs: '1.0', questionTs: 'q1', question: 'one?', run: () => undefined });
  assert.equal(registry.cancel(LANE, 'nope'), 'none');
  assert.equal(registry.cancel(laneKey('C9', '9.9'), 'q1'), 'none');
});

test('three queued questions start in FIFO order, and the queue glyphs follow', () => {
  const { registry, painted } = recorder();
  const started: string[] = [];
  const run = (name: string) => () => {
    started.push(name);
  };
  for (const name of ['q1', 'q2', 'q3', 'q4']) {
    registry.submit({
      channel: 'C1',
      rootTs: '1.0',
      questionTs: name,
      question: `${name}?`,
      run: run(name),
    });
  }
  assert.deepEqual(
    painted.filter((entry) => entry.ts !== 'q1').map((entry) => entry.glyph),
    ['one', 'two', 'three']
  );

  registry.finish(LANE, 'q1', 'answered');
  registry.finish(LANE, 'q2', 'answered');
  registry.finish(LANE, 'q3', 'answered');
  assert.deepEqual(started, ['q1', 'q2', 'q3', 'q4']);
  assert.equal(registry.queueLength(LANE), 0);
});

test('a duplicate finish for the same question does not advance the queue twice', () => {
  const { registry } = recorder();
  const started: string[] = [];
  const run = (name: string) => () => {
    started.push(name);
  };
  registry.submit({ channel: 'C1', rootTs: '1.0', questionTs: 'q1', question: 'one?', run: run('q1') });
  registry.submit({ channel: 'C1', rootTs: '1.0', questionTs: 'q2', question: 'two?', run: run('q2') });

  registry.finish(LANE, 'q1', 'answered');
  registry.finish(LANE, 'q1', 'answered');
  assert.deepEqual(started, ['q1', 'q2']);
});

test('find locates a running or queued question, and carries its run id', () => {  const { registry } = recorder();
  registry.submit({ channel: 'C1', rootTs: '1.0', questionTs: 'q1', question: 'one?', run: () => undefined });
  registry.submit({ channel: 'C1', rootTs: '1.0', questionTs: 'q2', question: 'two?', run: () => undefined });
  registry.trackRun(LANE, 'q1', 'run-1');

  assert.deepEqual(registry.find('C1', 'q1'), {
    lane: LANE,
    channel: 'C1',
    rootTs: '1.0',
    scope: 'running',
    runId: 'run-1',
  });
  assert.deepEqual(registry.find('C1', 'q2'), {
    lane: LANE,
    channel: 'C1',
    rootTs: '1.0',
    scope: 'queued',
    runId: null,
  });
  assert.equal(registry.find('C1', 'nope'), null);
  assert.equal(registry.find('C2', 'q1'), null);
});

test('the sixth waiting question in one thread overflows and is not queued', () => {
  const { registry, painted } = recorder();
  const started: string[] = [];
  const submit = (ts: string): string | null =>
    registry.submit({
      channel: 'C1',
      rootTs: '1.0',
      questionTs: ts,
      question: 'q?',
      run: () => {
        started.push(ts);
      },
    });

  submit('q0');
  for (let i = 1; i <= MAX_PENDING_PER_LANE; i += 1) {
    assert.notEqual(submit(`q${String(i)}`), QUEUE_OVERFLOW);
  }
  const glyph = submit('q6');

  assert.equal(glyph, QUEUE_OVERFLOW);
  assert.equal(registry.queueLength(LANE), MAX_PENDING_PER_LANE);
  assert.deepEqual(started, ['q0']);
  assert.deepEqual(painted.at(-1), { ts: 'q6', glyph: QUEUE_OVERFLOW });
});

test('the fifty-first waiting question across threads overflows', () => {
  const { registry } = recorder();
  // One running lane with five waiting questions, then nine more lanes of five.
  for (let lane = 0; lane < 10; lane += 1) {
    const channel = `C${String(lane)}`;
    registry.submit({ channel, rootTs: '1.0', questionTs: 'run', question: 'q?', run: () => undefined });
    for (let i = 0; i < MAX_PENDING_PER_LANE; i += 1) {
      registry.submit({
        channel,
        rootTs: '1.0',
        questionTs: `q${String(i)}`,
        question: 'q?',
        run: () => undefined,
      });
    }
  }

  const spare = laneKey('C10', '1.0');
  registry.submit({ channel: 'C10', rootTs: '1.0', questionTs: 'run', question: 'q?', run: () => undefined });
  const glyph = registry.submit({
    channel: 'C10',
    rootTs: '1.0',
    questionTs: 'overflow',
    question: 'q?',
    run: () => undefined,
  });

  assert.equal(glyph, QUEUE_OVERFLOW);
  assert.equal(registry.queueLength(spare), 0);
});

test('finishing a run frees a pending slot', () => {
  const { registry } = recorder();
  registry.submit({ channel: 'C1', rootTs: '1.0', questionTs: 'q0', question: 'q?', run: () => undefined });
  for (let i = 1; i <= MAX_PENDING_PER_LANE; i += 1) {
    registry.submit({
      channel: 'C1',
      rootTs: '1.0',
      questionTs: `q${String(i)}`,
      question: 'q?',
      run: () => undefined,
    });
  }
  assert.equal(
    registry.submit({ channel: 'C1', rootTs: '1.0', questionTs: 'full', question: 'q?', run: () => undefined }),
    QUEUE_OVERFLOW
  );

  registry.finish(LANE, 'q0', 'answered');
  const glyph = registry.submit({
    channel: 'C1',
    rootTs: '1.0',
    questionTs: 'freed',
    question: 'q?',
    run: () => undefined,
  });

  assert.notEqual(glyph, QUEUE_OVERFLOW);
  assert.equal(registry.queueLength(LANE), MAX_PENDING_PER_LANE);
});

test('the same mention delivered twice runs once', () => {
  const { registry, painted } = recorder();
  const started: string[] = [];
  const args = {
    channel: 'C1',
    rootTs: '1.0',
    questionTs: 'q1',
    question: 'one?',
    run: () => {
      started.push('q1');
    },
  };

  assert.equal(registry.submit(args), RUNNING);
  assert.equal(registry.submit(args), null);
  assert.deepEqual(started, ['q1']);
  assert.equal(painted.filter((entry) => entry.ts === 'q1').length, 1);
});
