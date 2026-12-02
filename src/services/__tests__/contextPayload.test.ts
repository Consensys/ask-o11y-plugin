import {
  contextSummary,
  decodeContext,
  encodeContext,
  exploreContextFrom,
  panelContextFrom,
  timeRangeFrom,
  WorkspaceContext,
} from '../contextPayload';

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

describe('Grafana extension contexts', () => {
  it('reads the time range from a DateTime range with raw relative values', () => {
    const range = timeRangeFrom({
      from: { valueOf: () => 1 },
      to: { valueOf: () => 2 },
      raw: { from: 'now-6h', to: 'now' },
    });

    expect(range).toEqual({ from: 'now-6h', to: 'now' });
  });

  it('builds a panel payload from the dashboard context', () => {
    const context = panelContextFrom({
      id: 7,
      title: 'Checkout latency',
      dashboard: { uid: 'checkout' },
      timeRange: { raw: { from: 'now-6h', to: 'now' } },
      targets: [{ expr: 'up' }],
    });

    expect(context).toMatchObject({
      source: 'panel',
      dashboardUid: 'checkout',
      panelId: 7,
      title: 'Checkout latency',
      timeRange: { from: 'now-6h', to: 'now' },
    });
    expect(context.queries).toHaveLength(1);
  });

  it('builds an Explore payload from its queries and range', () => {
    const context = exploreContextFrom({
      queries: [{ expr: 'a' }, { expr: 'b' }],
      range: { raw: { from: 'now-3h', to: 'now' } },
    });

    expect(context).toMatchObject({ source: 'explore', timeRange: { from: 'now-3h', to: 'now' } });
    expect(context.queries).toHaveLength(2);
  });

  it('still accepts plain string ranges', () => {
    expect(timeRangeFrom({ from: 'now-1h', to: 'now' })).toEqual({ from: 'now-1h', to: 'now' });
  });
});
