import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type MouseEvent as ReactMouseEvent, type RefObject } from 'react';
import type { Vec2 } from '../lib/geometry/kernel';
import { isTyping } from './shortcuts';
import { isTouch, tapSlop } from './touch';
import { focusViewport, panViewport, pinchViewport, zoomViewport, type ViewportBox } from './boardViewportMath';

type Gesture = { kind: 'pan'; id: number; at: Vec2 } | { kind: 'pinch'; distance: number; at: Vec2 } | { kind: 'wait' };

/** Changes the SVG viewBox itself so every existing getScreenCTM conversion still uses board millimetres. */
export function useBoardViewport(svg: RefObject<SVGSVGElement | null>, fit: ViewportBox, onNavigate?: () => void) {
  const [view, setView] = useState(fit);
  const current = useRef(view);
  const fitted = useRef(fit);
  fitted.current = fit;
  const cancel = useRef(onNavigate);
  cancel.current = onNavigate;
  const [panMode, setPanMode] = useState(false);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const space = useRef(false);
  const over = useRef(false);
  const touches = useRef(new Map<number, Vec2>());
  const gesture = useRef<Gesture | null>(null);
  const press = useRef<Vec2 | null>(null);
  const suppressClick = useRef(false);
  const change = (next: ViewportBox) => { current.current = next; setView(next); };
  useLayoutEffect(() => { change(fitted.current); }, [fit.x, fit.y, fit.w, fit.h]);

  const point = (at: Vec2): Vec2 => {
    const el = svg.current;
    const matrix = el?.getScreenCTM();
    if (!el || !matrix) return at;
    const p = el.createSVGPoint();
    p.x = at[0]; p.y = at[1];
    const world = p.matrixTransform(matrix.inverse());
    return [world.x, world.y];
  };
  const pan = (from: Vec2, to: Vec2) => {
    const a = point(from); const b = point(to);
    change(panViewport(current.current, [b[0] - a[0], b[1] - a[1]]));
  };
  const zoom = (factor: number, at?: Vec2) => {
    const v = current.current;
    change(zoomViewport(v, fitted.current, factor, at ?? [v.x + v.w / 2, v.y + v.h / 2]));
  };

  // React wheel handlers are passive. A native listener keeps wheel zoom inside the editor.
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (gesture.current) return;
      cancel.current?.();
      const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1);
      zoom(Math.exp(-Math.max(-300, Math.min(300, delta)) * 0.002), point([e.clientX, e.clientY]));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
    // The callbacks use refs so an active gesture survives a rerender.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [svg]);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || isTyping(e.target) || !over.current || (e.target as HTMLElement | null)?.closest('input, select, textarea')) return;
      e.preventDefault(); space.current = true; setSpaceHeld(true);
    };
    const up = (e: KeyboardEvent) => { if (e.code === 'Space') { space.current = false; setSpaceHeld(false); } };
    const blur = () => { space.current = false; setSpaceHeld(false); touches.current.clear(); gesture.current = null; cancel.current?.(); };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up); window.addEventListener('blur', blur);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', blur); };
  }, []);

  const pinch = () => {
    const [a, b] = [...touches.current.values()];
    return { at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as Vec2, distance: Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1])) };
  };
  const consume = (e: ReactPointerEvent) => { e.preventDefault(); e.stopPropagation(); };
  const end = (e: ReactPointerEvent) => {
    touches.current.delete(e.pointerId);
    if (!gesture.current) return;
    consume(e);
    if (svg.current?.hasPointerCapture?.(e.pointerId)) svg.current.releasePointerCapture(e.pointerId);
    gesture.current = touches.current.size ? { kind: 'wait' } : null;
  };
  return {
    view, zoom: fit.w / view.w, panMode, setPanMode,
    viewBox: `${view.x} ${view.y} ${view.w} ${view.h}`,
    fit: () => change(fitted.current),
    zoomBy: zoom,
    focus: (target: ViewportBox) => change(focusViewport(fitted.current, target)),
    svgProps: {
      className: panMode || spaceHeld ? 'board-viewport-pan' : undefined,
      onPointerEnter: () => { over.current = true; },
      onPointerLeave: () => { over.current = false; },
      onPointerDownCapture: (e: ReactPointerEvent) => {
        const at: Vec2 = [e.clientX, e.clientY];
        if (!gesture.current) { suppressClick.current = false; press.current = at; }
        if (e.pointerType === 'touch') touches.current.set(e.pointerId, at);
        if (touches.current.size >= 2) {
          cancel.current?.(); gesture.current = { kind: 'pinch', ...pinch() }; suppressClick.current = true;
        } else if (e.button === 1 || (e.button === 0 && (panMode || space.current))) {
          cancel.current?.(); gesture.current = { kind: 'pan', id: e.pointerId, at }; suppressClick.current = true;
        }
        if (gesture.current) { svg.current?.setPointerCapture(e.pointerId); consume(e); }
      },
      onPointerMoveCapture: (e: ReactPointerEvent) => {
        const at: Vec2 = [e.clientX, e.clientY];
        if (press.current && Math.hypot(at[0] - press.current[0], at[1] - press.current[1]) > tapSlop(isTouch(e))) suppressClick.current = true;
        if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, at);
        const g = gesture.current;
        if (!g) return;
        consume(e);
        if (g.kind === 'pan' && g.id === e.pointerId) { pan(g.at, at); gesture.current = { ...g, at }; }
        if (g.kind === 'pinch' && touches.current.size >= 2) {
          const next = pinch();
          change(pinchViewport(current.current, fitted.current, next.distance / g.distance, point(g.at), point(next.at)));
          gesture.current = { kind: 'pinch', ...next };
        }
      },
      onPointerUpCapture: end,
      onPointerCancelCapture: (e: ReactPointerEvent) => { suppressClick.current = true; end(e); },
      onClickCapture: (e: ReactMouseEvent) => { if (suppressClick.current) { e.preventDefault(); e.stopPropagation(); } },
      onAuxClick: (e: ReactMouseEvent) => { if (e.button === 1) e.preventDefault(); },
    },
  };
}
