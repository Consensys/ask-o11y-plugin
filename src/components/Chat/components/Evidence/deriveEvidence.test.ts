import { deriveEvidence } from './deriveEvidence';
import type { ChatMessage } from '../../types';

function assistant(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return { role: 'assistant', content: '', ...overrides };
}

describe('deriveEvidence', () => {
  it('derives one item per report and never duplicates an earlier item', () => {
    const first = assistant({ content: 'one', finalReport: { summary: 'first' } });
    const second = assistant({ content: 'two', finalReport: { summary: 'second' } });
    const followUp = assistant({ content: 'a follow-up' });
    const user: ChatMessage = { role: 'user', content: 'thanks' };

    const before = deriveEvidence([first, second]);
    const reportKeys = before.filter((item) => item.kind === 'report').map((item) => item.key);

    expect(reportKeys).toHaveLength(2);
    expect(new Set(reportKeys).size).toBe(2);

    const after = deriveEvidence([first, second, user, followUp]);

    expect(after.filter((item) => item.kind === 'report').map((item) => item.key)).toEqual(reportKeys);
  });

  it('derives a panel per query block and a citation group per message', () => {
    const message = assistant({
      content: '```promql\nup\n```',
      evidence: [{ id: 'e1', title: 'Up', summary: 'Target is up' }],
    });

    const items = deriveEvidence([message]);

    expect(items.map((item) => item.kind)).toEqual(['panel', 'citations']);
    expect(items[0].key).toBe('panel:0:0');
    expect(items[1].key).toBe('citations:0:0');
  });

  it('ignores user messages and empty assistant messages', () => {
    const items = deriveEvidence([
      { role: 'user', content: 'hello' },
      assistant({ content: 'plain answer' }),
    ]);

    expect(items).toEqual([]);
  });
});
