import React, { useState } from 'react';
import { useTheme2 } from '@grafana/ui';

export type WorkspacePaneTab = 'evidence' | 'page';

export interface WorkspacePaneProps {
  evidence: React.ReactNode;
  page: React.ReactNode;
  initialTab?: WorkspacePaneTab;
  /** Controlled tab, when the workspace switches it programmatically. */
  activeTab?: WorkspacePaneTab;
  onTabChange?: (tab: WorkspacePaneTab) => void;
}

/**
 * The right-hand pane of the workspace: derived evidence first, the embedded
 * Grafana page second. Both tabs stay mounted so switching does not reload the
 * iframe or lose the evidence selection.
 */
export function WorkspacePane({
  evidence,
  page,
  initialTab = 'evidence',
  activeTab,
  onTabChange,
}: WorkspacePaneProps): React.ReactElement {
  const theme = useTheme2();
  const [internalTab, setInternalTab] = useState<WorkspacePaneTab>(initialTab);
  const tab = activeTab ?? internalTab;

  const selectTab = (next: WorkspacePaneTab) => {
    setInternalTab(next);
    onTabChange?.(next);
  };

  return (
    <div className="flex flex-col h-full w-full min-w-0" style={{ backgroundColor: theme.colors.background.primary }}>
      <div role="tablist" aria-label="Workspace pane" className="flex items-center gap-1 border-b border-weak px-1.5 py-1 flex-shrink-0">
        <button
          role="tab"
          data-testid="workspace-tab-evidence"
          aria-selected={tab === 'evidence'}
          onClick={() => selectTab('evidence')}
          className={`px-2 py-0.5 text-xs rounded transition-colors ${
            tab === 'evidence' ? 'bg-secondary text-primary font-medium' : 'text-secondary hover:text-primary'
          }`}
        >
          Evidence
        </button>
        <button
          role="tab"
          data-testid="workspace-tab-page"
          aria-selected={tab === 'page'}
          onClick={() => selectTab('page')}
          className={`px-2 py-0.5 text-xs rounded transition-colors ${
            tab === 'page' ? 'bg-secondary text-primary font-medium' : 'text-secondary hover:text-primary'
          }`}
        >
          Page
        </button>
      </div>
      <div className="flex-1 min-h-0 overflow-hidden" hidden={tab !== 'evidence'} data-testid="workspace-evidence-tab">
        {evidence}
      </div>
      <div className="flex-1 min-h-0 overflow-hidden" hidden={tab !== 'page'} data-testid="workspace-page-tab">
        {page}
      </div>
    </div>
  );
}
