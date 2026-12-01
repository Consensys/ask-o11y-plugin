import React, { useEffect, useState } from 'react';
import { Icon, useTheme2 } from '@grafana/ui';

export interface WorkspaceLayoutProps {
  rail: React.ReactNode;
  chat: React.ReactNode;
  pane: React.ReactNode;
  railOpen: boolean;
  paneOpen: boolean;
  onToggleRail: () => void;
  onTogglePane: () => void;
  /** Side of the workspace that holds the evidence pane. */
  paneSide?: 'left' | 'right';
}

const NARROW_QUERY = '(max-width: 767px)';

/**
 * True when the workspace is narrower than 768px, where the rail and the pane
 * become drawers over the chat.
 */
export function useNarrowWorkspace(): boolean {
  const [narrow, setNarrow] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia(NARROW_QUERY).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const query = window.matchMedia(NARROW_QUERY);
    setNarrow(query.matches);
    const onChange = (event: MediaQueryListEvent) => setNarrow(event.matches);
    if (typeof query.addEventListener === 'function') {
      query.addEventListener('change', onChange);
      return () => query.removeEventListener('change', onChange);
    }
    // Older browsers only expose the deprecated listener API.
    query.addListener(onChange);
    return () => query.removeListener(onChange);
  }, []);

  return narrow;
}

/**
 * Three-area workspace: session rail, chat column, evidence pane. The rail and
 * the pane collapse; the chat column never unmounts. Below 768px the rail and
 * the pane render as drawers over the chat.
 */
export function WorkspaceLayout({
  rail,
  chat,
  pane,
  railOpen,
  paneOpen,
  onToggleRail,
  onTogglePane,
  paneSide = 'right',
}: WorkspaceLayoutProps): React.ReactElement {
  const theme = useTheme2();
  const narrow = useNarrowWorkspace();

  const chatColumn = (
    <div data-testid="workspace-chat" className="relative flex-1 min-w-0 flex flex-col overflow-hidden">
      {chat}
      {!paneOpen && (
        <button
          data-testid="workspace-open-pane"
          onClick={onTogglePane}
          className="absolute top-1/2 -translate-y-1/2 z-10 p-1 rounded border border-weak shadow"
          style={{ [paneSide === 'right' ? 'right' : 'left']: 0, backgroundColor: theme.colors.background.primary }}
          title="Open workspace pane"
          aria-label="Open workspace pane"
        >
          <Icon name={paneSide === 'right' ? 'angle-left' : 'angle-right'} size="sm" />
        </button>
      )}
    </div>
  );

  if (narrow) {
    const drawerSide = paneSide === 'right' ? 'right-0' : 'left-0';
    const railDrawerSide = paneSide === 'right' ? 'left-0' : 'right-0';
    return (
      <div data-testid="workspace" className="relative flex h-full w-full min-w-0 overflow-hidden">
        {chatColumn}
        {/* One drawer at a time below 768px: the pane takes precedence so the
            two overlays never stack on the same edge. */}
        {railOpen && !paneOpen && (
          <>
            <div
              data-testid="workspace-rail-backdrop"
              className="absolute inset-0 z-40"
              style={{ backgroundColor: theme.isDark ? 'rgba(0,0,0,0.6)' : 'rgba(0,0,0,0.4)' }}
              onClick={onToggleRail}
            />
            <div
              role="dialog"
              aria-label="Chat history"
              data-testid="workspace-rail-drawer"
              className={`absolute inset-y-0 ${railDrawerSide} z-50 w-80 max-w-[85%] overflow-hidden shadow-xl`}
            >
              {rail}
            </div>
          </>
        )}
        {paneOpen && (
          <div
            data-testid="workspace-pane-backdrop"
            className="absolute inset-0 z-40"
            style={{ backgroundColor: theme.isDark ? 'rgba(0,0,0,0.6)' : 'rgba(0,0,0,0.4)' }}
            onClick={onTogglePane}
          />
        )}
        <div
          role="dialog"
          aria-label="Workspace pane"
          data-testid="workspace-pane-drawer"
          data-plugin-workspace-pane
          hidden={!paneOpen}
          className={`absolute inset-y-0 ${drawerSide} z-50 w-full max-w-[92%] overflow-hidden shadow-xl`}
        >
          {pane}
        </div>
      </div>
    );
  }

  const railColumn = railOpen ? (
    <aside data-testid="workspace-rail" className="flex-shrink-0 h-full overflow-hidden">
      {rail}
    </aside>
  ) : null;

  // The pane stays mounted when collapsed so the evidence selection and the
  // embedded page survive. Only the narrow drawer is hidden while closed.
  const paneColumn = (
    <aside
      data-testid="workspace-pane"
      data-plugin-workspace-pane
      hidden={!paneOpen}
      className="relative flex-shrink-0 h-full flex flex-col overflow-hidden border-weak"
      style={{ width: '32%', minWidth: 360, maxWidth: '55%', borderLeftWidth: paneSide === 'right' ? 1 : 0, borderRightWidth: paneSide === 'left' ? 1 : 0 }}
    >
      <button
        data-testid="workspace-toggle-pane"
        onClick={onTogglePane}
        className="absolute top-1/2 -translate-y-1/2 z-10 p-1 rounded border border-weak shadow"
        style={{
          [paneSide === 'right' ? 'left' : 'right']: 0,
          backgroundColor: theme.colors.background.primary,
        }}
        title="Collapse workspace pane"
        aria-label="Collapse workspace pane"
      >
        <Icon name={paneSide === 'right' ? 'angle-right' : 'angle-left'} size="sm" />
      </button>
      {pane}
    </aside>
  );

  return (
    <div data-testid="workspace" className="flex h-full w-full min-w-0 overflow-hidden">
      {railColumn}
      {paneSide === 'left' ? paneColumn : null}
      {chatColumn}
      {paneSide === 'right' ? paneColumn : null}
    </div>
  );
}
