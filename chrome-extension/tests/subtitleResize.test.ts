import { describe, expect, it } from 'vitest';
import {
  clampOverlayDimensions,
  clampOverlayPosition,
  computeResizedBounds,
  MIN_OVERLAY_HEIGHT,
  MIN_OVERLAY_WIDTH,
  VIEWPORT_MARGIN,
} from '../src/lib/subtitles/resize';

describe('subtitle resize geometry helpers', () => {
  const originRect = { left: 260, top: 400, width: 600, height: 200 };
  const viewportWidth = 1280;
  const viewportHeight = 720;

  it('resizes east and south edges and clamps to minimum dimensions', () => {
    const grown = computeResizedBounds({
      edge: 'se',
      startX: 860,
      startY: 600,
      currentX: 980,
      currentY: 660,
      originRect,
      viewportWidth,
      viewportHeight,
    });
    expect(grown).toEqual({ left: 260, top: 400, width: 720, height: 260 });

    const shrunk = computeResizedBounds({
      edge: 'se',
      startX: 860,
      startY: 600,
      currentX: 300,
      currentY: 420,
      originRect,
      viewportWidth,
      viewportHeight,
    });
    expect(shrunk.width).toBe(MIN_OVERLAY_WIDTH);
    expect(shrunk.height).toBe(MIN_OVERLAY_HEIGHT);
    expect(shrunk.left).toBe(260);
    expect(shrunk.top).toBe(400);
  });

  it('anchors opposite right/bottom edges when resizing north-west corner', () => {
    const resized = computeResizedBounds({
      edge: 'nw',
      startX: 260,
      startY: 400,
      currentX: 160,
      currentY: 320,
      originRect,
      viewportWidth,
      viewportHeight,
    });
    expect(resized).toEqual({ left: 160, top: 320, width: 700, height: 280 });
    expect(resized.left + resized.width).toBe(originRect.left + originRect.width);
    expect(resized.top + resized.height).toBe(originRect.top + originRect.height);

    // Dragging past minimum does not push right/bottom edge
    const clampedMin = computeResizedBounds({
      edge: 'nw',
      startX: 260,
      startY: 400,
      currentX: 800,
      currentY: 580,
      originRect,
      viewportWidth,
      viewportHeight,
    });
    expect(clampedMin.width).toBe(MIN_OVERLAY_WIDTH);
    expect(clampedMin.height).toBe(MIN_OVERLAY_HEIGHT);
    expect(clampedMin.left + clampedMin.width).toBe(860);
    expect(clampedMin.top + clampedMin.height).toBe(600);
  });

  it('clamps resize within viewport margins (8px each side, max = viewport - 16)', () => {
    const oversized = computeResizedBounds({
      edge: 'se',
      startX: 860,
      startY: 600,
      currentX: 3000,
      currentY: 2000,
      originRect: { left: 8, top: 8, width: 600, height: 200 },
      viewportWidth: 1000,
      viewportHeight: 600,
    });
    expect(oversized.width).toBe(1000 - VIEWPORT_MARGIN * 2);
    expect(oversized.height).toBe(600 - VIEWPORT_MARGIN * 2);
  });

  it('clamps persisted dimensions and position to smaller viewports', () => {
    expect(clampOverlayDimensions(900, 500, 800, 400)).toEqual({
      width: 784,
      height: 384,
    });
    expect(clampOverlayDimensions(100, 50, 800, 400)).toEqual({
      width: MIN_OVERLAY_WIDTH,
      height: MIN_OVERLAY_HEIGHT,
    });
    expect(clampOverlayDimensions(null, null, 800, 400)).toEqual({
      width: null,
      height: null,
    });

    expect(clampOverlayPosition(700, 350, 400, 200, 800, 400)).toEqual({
      left: 392,
      top: 192,
    });
  });
});
