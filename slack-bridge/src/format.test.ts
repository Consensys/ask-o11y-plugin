/**
 * Tests for `format.ts` — Markdown conversion and Slack chunking.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { splitSlackMessage, toSlackMarkdown } from './format.ts';

test('bold, links, headings and rules convert to Slack syntax', () => {
  assert.equal(toSlackMarkdown('**slow**'), '*slow*');
  assert.equal(toSlackMarkdown('__slow__'), '*slow*');
  assert.equal(toSlackMarkdown('# Root cause'), '*Root cause*');
  assert.equal(toSlackMarkdown('### Detail'), '*Detail*');
  assert.equal(toSlackMarkdown('See [the runbook](https://example.com/rb).'), 'See <https://example.com/rb|the runbook>.');
  assert.equal(toSlackMarkdown('---'), '—'.repeat(20));
});

test('code fences and inline code are untouched', () => {
  const fenced = '```sql\nSELECT **x** FROM [t](u)\n```';
  assert.equal(toSlackMarkdown(fenced), fenced);
  assert.equal(toSlackMarkdown('use `**literal**` here'), 'use `**literal**` here');
});

test('a heading inside a code fence is not converted', () => {
  const fenced = '```\n# not a heading\n```';
  assert.equal(toSlackMarkdown(fenced), fenced);
});

test('three or more blank lines collapse to one', () => {
  assert.equal(toSlackMarkdown('a\n\n\n\nb'), 'a\n\nb');
});

test('splitSlackMessage never returns an empty chunk', () => {
  assert.deepEqual(splitSlackMessage(''), []);
  assert.deepEqual(splitSlackMessage('   \n\n '), []);
});

test('a single chunk under the limit is returned as is', () => {
  assert.deepEqual(splitSlackMessage('short answer'), ['short answer']);
});

test('chunks split on line boundaries and stay under the limit', () => {
  const lines = Array.from({ length: 200 }, (_, i) => `line ${String(i)}`);
  const chunks = splitSlackMessage(lines.join('\n'), 100);
  assert.ok(chunks.length > 1);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= 100);
    assert.ok(chunk.trim() !== '');
  }
  assert.equal(chunks.join('\n'), lines.join('\n'));
});

test('an open fence is closed and reopened across a split', () => {
  const body = Array.from({ length: 100 }, (_, i) => `row ${String(i)}`).join('\n');
  const text = `\`\`\`ts\n${body}\n\`\`\``;
  const chunks = splitSlackMessage(text, 120);
  assert.ok(chunks.length > 1);
  const first = chunks[0];
  assert.ok(first !== undefined);
  assert.ok(first.startsWith('```ts\n'));
  assert.ok(first.endsWith('```'));
  for (let i = 1; i < chunks.length; i += 1) {
    const chunk = chunks[i];
    assert.ok(chunk !== undefined);
    assert.ok(chunk.startsWith('```ts\n'), `chunk ${String(i)} reopens the fence`);
  }
  const last = chunks[chunks.length - 1];
  assert.ok(last !== undefined);
  assert.ok(!last.endsWith('```\n```'));
});

test('a line longer than the limit is cut instead of dropped', () => {
  const long = 'x'.repeat(250);
  const chunks = splitSlackMessage(long, 100);
  assert.ok(chunks.length > 1);
  assert.equal(chunks.join(''), long);
});
