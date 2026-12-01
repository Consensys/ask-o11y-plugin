/**
 * Chat surface state.
 *
 * `inline` means chat occupies the app page on its own. `docked` means a
 * Grafana page is shown beside chat in the split layout.
 *
 * The surface derives from `showSidePanel` in `useSidePanelState`, the single
 * source of truth that already drives the embedded page. Do not add a second
 * source of truth.
 */

export type ChatSurface = 'inline' | 'docked';

export function useChatSurface(showSidePanel: boolean): ChatSurface {
  return showSidePanel ? 'docked' : 'inline';
}
