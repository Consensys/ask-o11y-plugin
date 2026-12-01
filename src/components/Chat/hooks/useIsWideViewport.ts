/**
 * Viewport width check for the chat surface.
 *
 * 768px is Grafana's `md` breakpoint. At and above it the session sidebar is
 * docked beside chat; below it the sidebar is an overlay drawer and the chat
 * column takes the full width.
 *
 * `useMedia` listens to a `matchMedia` query, so the check runs only when the
 * breakpoint is crossed instead of on every resize event.
 */

import { useMedia } from 'react-use';

export const CHAT_WIDE_VIEWPORT_QUERY = '(min-width: 768px)';

export function useIsWideViewport(): boolean {
  return useMedia(CHAT_WIDE_VIEWPORT_QUERY);
}
