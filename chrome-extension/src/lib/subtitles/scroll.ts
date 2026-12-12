export const PAUSE_SCROLL_THRESHOLD_PX = 32;
export const RESUME_SCROLL_THRESHOLD_PX = 16;

export interface ScrollMetrics {
  scrollHeight: number;
  scrollTop: number;
  clientHeight: number;
}

export function computeDistanceFromBottom(metrics: ScrollMetrics): number {
  return Math.max(0, metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight);
}

/**
 * Hysteresis for sticky auto-scroll:
 * - While active, pause only once user scrolls > 32px above bottom.
 * - While paused, re-enable once user scrolls within <= 16px of bottom.
 */
export function nextStickyAutoScrollState(
  currentlySticky: boolean,
  metrics: ScrollMetrics,
): boolean {
  const distance = computeDistanceFromBottom(metrics);
  if (currentlySticky) {
    return distance <= PAUSE_SCROLL_THRESHOLD_PX;
  }
  return distance <= RESUME_SCROLL_THRESHOLD_PX;
}

export function scrollToBottom(element: {
  scrollTop: number;
  scrollHeight: number;
}): void {
  element.scrollTop = element.scrollHeight;
}
