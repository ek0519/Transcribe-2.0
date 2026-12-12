export const MIN_OVERLAY_WIDTH = 320;
export const MIN_OVERLAY_HEIGHT = 120;
export const VIEWPORT_MARGIN = 8;

export type ResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export interface OverlayRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function clampOverlayDimensions(
  width: number | null,
  height: number | null,
  viewportWidth: number,
  viewportHeight: number,
): { width: number | null; height: number | null } {
  const maxWidth = Math.max(MIN_OVERLAY_WIDTH, viewportWidth - VIEWPORT_MARGIN * 2);
  const maxHeight = Math.max(MIN_OVERLAY_HEIGHT, viewportHeight - VIEWPORT_MARGIN * 2);

  return {
    width: width === null ? null : Math.round(clamp(width, MIN_OVERLAY_WIDTH, maxWidth)),
    height: height === null ? null : Math.round(clamp(height, MIN_OVERLAY_HEIGHT, maxHeight)),
  };
}

export function clampOverlayPosition(
  left: number,
  top: number,
  width: number,
  height: number,
  viewportWidth: number,
  viewportHeight: number,
): { left: number; top: number } {
  const maxLeft = Math.max(VIEWPORT_MARGIN, viewportWidth - width - VIEWPORT_MARGIN);
  const maxTop = Math.max(VIEWPORT_MARGIN, viewportHeight - height - VIEWPORT_MARGIN);
  return {
    left: Math.round(clamp(left, VIEWPORT_MARGIN, maxLeft)),
    top: Math.round(clamp(top, VIEWPORT_MARGIN, maxTop)),
  };
}

export interface ResizeInput {
  edge: ResizeEdge;
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
  originRect: OverlayRect;
  viewportWidth: number;
  viewportHeight: number;
}

export function computeResizedBounds(input: ResizeInput): OverlayRect {
  const {
    edge,
    startX,
    startY,
    currentX,
    currentY,
    originRect,
    viewportWidth,
    viewportHeight,
  } = input;

  const dx = currentX - startX;
  const dy = currentY - startY;

  let left = originRect.left;
  let top = originRect.top;
  let width = originRect.width;
  let height = originRect.height;

  const rightBound = Math.max(originRect.left + MIN_OVERLAY_WIDTH, viewportWidth - VIEWPORT_MARGIN);
  const bottomBound = Math.max(originRect.top + MIN_OVERLAY_HEIGHT, viewportHeight - VIEWPORT_MARGIN);

  if (edge.includes('e')) {
    const newRight = clamp(
      originRect.left + originRect.width + dx,
      originRect.left + MIN_OVERLAY_WIDTH,
      rightBound,
    );
    width = newRight - originRect.left;
  }

  if (edge.includes('w')) {
    const originRight = Math.min(originRect.left + originRect.width, viewportWidth - VIEWPORT_MARGIN);
    const maxLeft = originRight - MIN_OVERLAY_WIDTH;
    const minLeft = Math.min(VIEWPORT_MARGIN, maxLeft);
    left = clamp(originRect.left + dx, minLeft, maxLeft);
    width = originRight - left;
  }

  if (edge.includes('s')) {
    const newBottom = clamp(
      originRect.top + originRect.height + dy,
      originRect.top + MIN_OVERLAY_HEIGHT,
      bottomBound,
    );
    height = newBottom - originRect.top;
  }

  if (edge.includes('n')) {
    const originBottom = Math.min(originRect.top + originRect.height, viewportHeight - VIEWPORT_MARGIN);
    const maxTop = originBottom - MIN_OVERLAY_HEIGHT;
    const minTop = Math.min(VIEWPORT_MARGIN, maxTop);
    top = clamp(originRect.top + dy, minTop, maxTop);
    height = originBottom - top;
  }

  const clampedDims = clampOverlayDimensions(width, height, viewportWidth, viewportHeight);
  const finalWidth = clampedDims.width ?? width;
  const finalHeight = clampedDims.height ?? height;
  const clampedPos = clampOverlayPosition(
    left,
    top,
    finalWidth,
    finalHeight,
    viewportWidth,
    viewportHeight,
  );

  return {
    left: clampedPos.left,
    top: clampedPos.top,
    width: finalWidth,
    height: finalHeight,
  };
}
