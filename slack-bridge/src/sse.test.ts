/**
 * Tests for `sse.ts` — chunk boundaries, keepalives and unknown fields.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSSEParser, type SSEFrame } from './sse.ts';

function collect(): { frames: SSEFrame[]; feed: (chunk: string) => void; end: () => void } {
  const frames: SSEFrame[] = [];
  const parser = createSSEParser((frame) => frames.push(frame));
  return { frames, feed: parser.feed, end: parser.end };
}

test('a frame split across chunks is delivered once, whole', () => {
  const parser = collect();
  parser.feed('data: {"type":"cont');
  parser.feed('ent","data":{"content":"hel');
  parser.feed('lo"},"sequence":1}\n');
  parser.feed('\n');
  assert.equal(parser.frames.length, 1);
  assert.deepEqual(parser.frames[0], {
    type: 'content',
    data: { content: 'hello' },
    sequence: 1,
  });
});

test('a comment keepalive is ignored and does not break the next frame', () => {
  const parser = collect();
  parser.feed(': keepalive\n\n');
  parser.feed('data: {"type":"done","data":{"toolCallCount":2},"sequence":9}\n\n');
  assert.equal(parser.frames.length, 1);
  assert.equal(parser.frames[0]?.type, 'done');
  assert.deepEqual(parser.frames[0]?.data, { toolCallCount: 2 });
});

test('repeated data lines are joined with a newline', () => {
  const parser = collect();
  parser.feed('data: {"type":"content",\ndata: "data":{"content":"x"}}\n\n');
  assert.equal(parser.frames.length, 1);
  assert.deepEqual(parser.frames[0]?.data, { content: 'x' });
});

test('CRLF line endings are tolerated, even split between chunks', () => {
  const parser = collect();
  parser.feed('data: {"type":"content","data":{"content":"a"}}\r');
  parser.feed('\n\r\n');
  assert.equal(parser.frames.length, 1);
  assert.equal(parser.frames[0]?.type, 'content');
});

test('unknown fields and malformed JSON are ignored', () => {
  const parser = collect();
  parser.feed('event: ping\nid: 7\ndata: not json\n\n');
  parser.feed('data: {"nope":true}\n\n');
  parser.feed('data: {"type":"content","data":{"content":"ok"}}\n\n');
  assert.equal(parser.frames.length, 1);
  assert.deepEqual(parser.frames[0]?.data, { content: 'ok' });
});

test('a final frame without a trailing blank line arrives on end()', () => {
  const parser = collect();
  parser.feed('data: {"type":"done","data":{}}');
  assert.equal(parser.frames.length, 0);
  parser.end();
  assert.equal(parser.frames.length, 1);
  assert.equal(parser.frames[0]?.type, 'done');
});
