import { getBackendSrv, getDataSourceSrv } from '@grafana/runtime';

export type ContextAttachmentKind = 'datasource' | 'dashboard' | 'label';

/** One pickable context item, and one rendered attachment chip. */
export interface ContextAttachment {
  id: string;
  kind: ContextAttachmentKind;
  label: string;
  datasourceUid?: string;
}

export interface ContextSourceBuckets {
  datasources: ContextAttachment[];
  dashboards: ContextAttachment[];
  labels: ContextAttachment[];
}

const EMPTY_BUCKETS: ContextSourceBuckets = { datasources: [], dashboards: [], labels: [] };

async function loadDatasources(): Promise<ContextAttachment[]> {
  try {
    const list = getDataSourceSrv().getList();
    return list.map((ds) => ({
      id: `datasource:${ds.uid}`,
      kind: 'datasource' as const,
      label: ds.name,
      datasourceUid: ds.uid,
    }));
  } catch {
    return [];
  }
}

async function loadDashboards(): Promise<ContextAttachment[]> {
  try {
    const results = await getBackendSrv().get('/api/search', { type: 'dash-db', limit: 20 });
    if (!Array.isArray(results)) {
      return [];
    }
    return results
      .filter((hit: { uid?: string; title?: string }) => Boolean(hit.uid && hit.title))
      .map((hit: { uid: string; title: string }) => ({
        id: `dashboard:${hit.uid}`,
        kind: 'dashboard' as const,
        label: hit.title,
      }));
  } catch {
    return [];
  }
}

async function loadLabels(): Promise<ContextAttachment[]> {
  try {
    const prometheus = getDataSourceSrv()
      .getList()
      .find((ds) => ds.type === 'prometheus');
    if (!prometheus) {
      return [];
    }
    const names = await getBackendSrv().get(`/api/datasources/uid/${prometheus.uid}/resources/api/v1/labels`);
    const list: string[] = Array.isArray(names?.data) ? names.data : Array.isArray(names) ? names : [];
    return list.map((name) => ({
      id: `label:${prometheus.uid}:${name}`,
      kind: 'label' as const,
      label: name,
      datasourceUid: prometheus.uid,
    }));
  } catch {
    return [];
  }
}

/** The three `@` buckets, each loaded best-effort so one failure leaves the rest. */
export async function loadContextSources(): Promise<ContextSourceBuckets> {
  const [datasources, dashboards, labels] = await Promise.all([loadDatasources(), loadDashboards(), loadLabels()]);
  if (datasources.length === 0 && dashboards.length === 0 && labels.length === 0) {
    return EMPTY_BUCKETS;
  }
  return { datasources, dashboards, labels };
}
