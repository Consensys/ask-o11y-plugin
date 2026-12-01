import { contextSummary, decodeContext, encodeContext, WorkspaceContext } from '../contextPayload';

const panelContext: WorkspaceContext = {
  source: 'panel',
  dashboardUid: 'service-overview',
  panelId: 3,
  title: 'Service overview',
  timeRange: { from: 'now-6h', to: 'now' },
  queries: [{ expr: 'up' }],
};

describe('contextPayload', () => {
  it('round-trips a panel payload as base64url', () => {
    const encoded = encodeContext(panelContext);

    expect(encoded).not.toMatch(/[+/=]/);
    expect(decodeContext(encoded)).toEqual(panelContext);
  });

  it('returns null for a malformed payload and never throws', () => {
    expect(decodeContext(null)).toBeNull();
    expect(decodeContext('')).toBeNull();
    expect(decodeContext('not-json')).toBeNull();
    expect(decodeContext('%%%not-base64%%%')).toBeNull();
  });

  it('returns null for an over-long payload', () => {
    expect(decodeContext('A'.repeat(5000))).toBeNull();
  });

  it('returns null for a payload with an unknown source', () => {
    // {"source":"elsewhere"}
    expect(decodeContext('eyJzb3VyY2UiOiJlbHNld2hlcmUifQ')).toBeNull();
  });

  it('names the dashboard, the panel and the time range in the summary chips', () => {
    const chips = contextSummary(panelContext);

    expect(chips).toContain('Service overview');
    expect(chips).toContain('Panel 3');
    expect(chips.join(' ')).toContain('now-6h');
    expect(chips.join(' ')).toContain('now');
  });

  it('summarises an Explore payload by its queries', () => {
    const chips = contextSummary({ source: 'explore', queries: [{ expr: 'a' }, { expr: 'b' }] });

    expect(chips.join(' ')).toContain('2 queries');
  });
});
