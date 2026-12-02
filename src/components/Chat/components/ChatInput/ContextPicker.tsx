import React, { useEffect, useMemo, useState } from 'react';
import { useTheme2 } from '@grafana/ui';
import { ContextAttachment, ContextSourceBuckets, loadContextSources } from './contextSources';

export interface ContextPickerProps {
  attachments: ContextAttachment[];
  onAttachmentsChange: (attachments: ContextAttachment[]) => void;
  onClose: () => void;
}

const BUCKETS: Array<{ key: keyof ContextSourceBuckets; label: string }> = [
  { key: 'datasources', label: 'Data sources' },
  { key: 'dashboards', label: 'Dashboards' },
  { key: 'labels', label: 'Labels' },
];

/**
 * The `@` context picker: three buckets, each item becomes a removable chip
 * above the input. Loading is best-effort; an empty bucket is not an error.
 */
export function ContextPicker({ attachments, onAttachmentsChange, onClose }: ContextPickerProps): React.ReactElement {
  const theme = useTheme2();
  const [sources, setSources] = useState<ContextSourceBuckets>({ datasources: [], dashboards: [], labels: [] });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    loadContextSources()
      .then((loaded) => {
        if (!cancelled) {
          setSources(loaded);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const attachedIds = useMemo(() => new Set(attachments.map((attachment) => attachment.id)), [attachments]);

  const toggle = (item: ContextAttachment) => {
    if (attachedIds.has(item.id)) {
      onAttachmentsChange(attachments.filter((attachment) => attachment.id !== item.id));
    } else {
      onAttachmentsChange([...attachments, item]);
    }
  };

  return (
    <div
      data-testid="context-picker"
      className="absolute bottom-full mb-2 left-0 z-20 w-72 max-h-72 overflow-auto rounded border border-weak shadow-lg p-2"
      style={{ backgroundColor: theme.colors.background.primary }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          onClose();
        }
      }}
    >
      {loading && <div className="px-1 py-2 text-xs text-secondary">Loading context…</div>}
      {!loading &&
        BUCKETS.map((bucket) => {
          const items = sources[bucket.key];
          return (
            <div key={bucket.key} className="mb-2 last:mb-0">
              <div className="px-1 pb-1 text-xs font-medium text-secondary uppercase tracking-wide">{bucket.label}</div>
              {items.length === 0 ? (
                <div className="px-1 text-xs text-disabled">Nothing available</div>
              ) : (
                items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`context-option-${item.id}`}
                    aria-pressed={attachedIds.has(item.id)}
                    onClick={() => toggle(item)}
                    className="w-full px-1 py-1 text-left text-xs rounded text-primary hover:bg-secondary transition-colors"
                  >
                    {attachedIds.has(item.id) ? `✓ ${item.label}` : item.label}
                  </button>
                ))
              )}
            </div>
          );
        })}
    </div>
  );
}
