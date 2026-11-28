import { describe, expect, it } from 'vitest';
import { boardPointerDelta, focusViewport, panViewport, pinchViewport, zoomViewport } from '../src/components/boardViewportMath';

describe('board viewport', () => {
  const fit = { x: -10, y: -20, w: 200, h: 100 };
  it('keeps the cursor on the same board point while zooming', () => {
    expect(zoomViewport(fit, fit, 2, [40, 5])).toEqual({ x: 15, y: -7.5, w: 100, h: 50 });
  });
  it('limits extreme wheel input while preserving the anchor', () => {
    expect(zoomViewport(fit, fit, 1000, [90, 30])).toEqual({ x: 85, y: 27.5, w: 10, h: 5 });
    expect(zoomViewport(fit, fit, 0.0001, [90, 30])).toEqual({ x: -310, y: -170, w: 800, h: 400 });
  });
  it('moves the board with a drag measured in SVG coordinates', () => {
    expect(panViewport(fit, [30, -15])).toEqual({ x: -40, y: -5, w: 200, h: 100 });
  });
  it('keeps a moving pinch midpoint anchored to its original board point', () => {
    expect(pinchViewport(fit, fit, 2, [40, 5], [60, 15])).toEqual({ x: 5, y: -12.5, w: 100, h: 50 });
  });
  it('uses the current board transform for both ends of an attachment drag after reflow', () => {
    // Opening the inspector halves the scale and changes the SVG's screen origin.
    const currentBoard = ([x, y]: [number, number]): [number, number] => [(x - 80) / 2, 100 - (y - 20) / 2];
    expect(boardPointerDelta([100, 60], [120, 70], currentBoard)).toEqual([10, -5]);
    // The reflow alone, without pointer movement, never moves an attachment.
    expect(boardPointerDelta([100, 60], [100, 60], currentBoard)).toEqual([0, 0]);
  });
  it('frames a tall selection without clipping and retains viewport aspect ratio', () => {
    expect(focusViewport(fit, { x: 50, y: 10, w: 10, h: 40 })).toEqual({ x: 5, y: 5, w: 100, h: 50 });
  });
  it('limits focusing tiny selections to a useful maximum zoom', () => {
    expect(focusViewport(fit, { x: 50, y: 10, w: 0, h: 0 })).toEqual({ x: 45, y: 7.5, w: 10, h: 5 });
  });
});
