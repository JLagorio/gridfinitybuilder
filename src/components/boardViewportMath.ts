import type { Vec2 } from '../lib/geometry/kernel';

/** SVG coordinates: x right, y down. Zoom is relative to the fitted board. */
export interface ViewportBox { x: number; y: number; w: number; h: number }
export const MIN_BOARD_ZOOM = 0.25;
export const MAX_BOARD_ZOOM = 20;

export function zoomViewport(view: ViewportBox, fit: ViewportBox, factor: number, at: Vec2): ViewportBox {
  const zoom = Math.max(MIN_BOARD_ZOOM, Math.min(MAX_BOARD_ZOOM, (fit.w / view.w) * factor));
  const w = fit.w / zoom;
  const h = fit.h / zoom;
  return { x: at[0] - ((at[0] - view.x) / view.w) * w, y: at[1] - ((at[1] - view.y) / view.h) * h, w, h };
}

export function panViewport(view: ViewportBox, delta: Vec2): ViewportBox {
  return { ...view, x: view.x - delta[0], y: view.y - delta[1] };
}

export function focusViewport(fit: ViewportBox, target: ViewportBox): ViewportBox {
  const zoom = Math.max(MIN_BOARD_ZOOM, Math.min(MAX_BOARD_ZOOM, fit.w / Math.max(target.w * 1.25, 1), fit.h / Math.max(target.h * 1.25, 1)));
  const w = fit.w / zoom;
  const h = fit.h / zoom;
  return { x: target.x + target.w / 2 - w / 2, y: target.y + target.h / 2 - h / 2, w, h };
}

/** Both midpoints are converted with the same pre-gesture CTM; no intermediate DOM update is needed. */
export function pinchViewport(view: ViewportBox, fit: ViewportBox, factor: number, from: Vec2, to: Vec2): ViewportBox {
  const moved = panViewport(view, [to[0] - from[0], to[1] - from[1]]);
  return zoomViewport(moved, fit, factor, from);
}

/** Reconvert the original screen point after layout changes, rather than mixing two different SVG transforms. */
export function boardPointerDelta(from: Vec2, to: Vec2, toBoard: (screen: Vec2) => Vec2): Vec2 {
  const start = toBoard(from);
  const now = toBoard(to);
  return [now[0] - start[0], now[1] - start[1]];
}
