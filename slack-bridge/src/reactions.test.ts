/**
 * Tests for `reactions.ts` — injected fake API, no network.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CANCELLED,
  CANCEL_GLYPHS,
  QUEUE_OVERFLOW,
  RUNNING,
  queueGlyph,
  setReaction,
  type ReactionArgs,
  type ReactionsApi,
} from './reactions.ts';

type Fake = {
  api: ReactionsApi;
  added: ReactionArgs[];
  removed: ReactionArgs[];
};

function fakeApi(failure: { on: 'add' | 'remove'; error: unknown } | null = null): Fake {
  const added: ReactionArgs[] = [];
  const removed: ReactionArgs[] = [];
  const fail = (on: 'add' | 'remove'): void => {
    if (failure !== null && failure.on === on) {
      throw failure.error;
    }
  };
  return {
    api: {
      async add(args) {
        fail('add');
        added.push(args);
      },
      async remove(args) {
        fail('remove');
        removed.push(args);
      },
    },
    added,
    removed,
  };
}

const slackError = (error: string): unknown => ({ data: { error } });

test('queueGlyph counts from one and overflows past the fifth', () => {
  assert.equal(queueGlyph(1), 'one');
  assert.equal(queueGlyph(2), 'two');
  assert.equal(queueGlyph(5), 'five');
  assert.equal(queueGlyph(6), QUEUE_OVERFLOW);
  assert.equal(queueGlyph(99), QUEUE_OVERFLOW);
});

test('queueGlyph clamps a position below one and a non-finite position', () => {
  assert.equal(queueGlyph(0), 'one');
  assert.equal(queueGlyph(-3), 'one');
  assert.equal(queueGlyph(Number.NaN), QUEUE_OVERFLOW);
});

test('cancel glyphs are the stop-shaped reactions only', () => {
  assert.ok(CANCEL_GLYPHS.has('x'));
  assert.ok(CANCEL_GLYPHS.has('octagonal_sign'));
  assert.ok(!CANCEL_GLYPHS.has('white_check_mark'));
  assert.ok(!CANCEL_GLYPHS.has(RUNNING));
});

test('setReaction adds the glyph and removes the previous one first', async () => {
  const fake = fakeApi();
  await setReaction(fake.api, 'C1', '1.1', 'one', () => undefined);
  await setReaction(fake.api, 'C1', '1.1', RUNNING, () => undefined);
  assert.deepEqual(fake.removed, [{ channel: 'C1', timestamp: '1.1', name: 'one' }]);
  assert.deepEqual(fake.added, [
    { channel: 'C1', timestamp: '1.1', name: 'one' },
    { channel: 'C1', timestamp: '1.1', name: RUNNING },
  ]);
});

test('setReaction tolerates no_reaction, already_reacted and message_not_found', async () => {
  const cases: Array<{ on: 'add' | 'remove'; error: string; prime: boolean }> = [
    { on: 'remove', error: 'no_reaction', prime: true },
    { on: 'add', error: 'already_reacted', prime: false },
    { on: 'add', error: 'message_not_found', prime: false },
  ];
  for (const row of cases) {
    const reported: string[] = [];
    const fake = fakeApi({ on: row.on, error: slackError(row.error) });
    if (row.prime) {
      // Seed a previous glyph with a healthy call, then fail the next one.
      await setReaction(fake.api, 'C1', '9.9', 'one', () => undefined);
    }
    const key = row.prime ? '9.9' : '1.1';
    await setReaction(fake.api, 'C1', key, CANCELLED, (line) => reported.push(line));
    assert.deepEqual(reported, [], `a tolerated ${row.on} ${row.error} must not report`);
  }
});

test('setReaction never rejects on a thrown non-Slack error, and reports it once', async () => {
  const reported: string[] = [];
  const fake = fakeApi({ on: 'add', error: new Error('socket hang up') });
  await setReaction(fake.api, 'C1', '1.1', RUNNING, (line) => reported.push(line));
  assert.equal(reported.length, 1);
  assert.match(reported[0] ?? '', /add hourglass_flowing_sand failed/);
});
