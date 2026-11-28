import type { useBoardViewport } from './useBoardViewport';
import type { ViewportBox } from './boardViewportMath';
import './boardViewport.css';

export function BoardViewportToolbar({ viewport, selection }: { viewport: ReturnType<typeof useBoardViewport>; selection: ViewportBox | null }) {
  return (
    <div className="board-viewport-toolbar" role="toolbar" aria-label="Board view controls">
      <button type="button" aria-label="Zoom out" title="Zoom out" disabled={viewport.zoom <= 0.25} onClick={() => viewport.zoomBy(1 / 1.25)}>−</button>
      <output aria-label="Board zoom">{Math.round(viewport.zoom * 100)}%</output>
      <button type="button" aria-label="Zoom in" title="Zoom in" disabled={viewport.zoom >= 20} onClick={() => viewport.zoomBy(1.25)}>+</button>
      <button type="button" onClick={viewport.fit} title="Show the whole board">Fit</button>
      <button type="button" disabled={!selection} onClick={() => selection && viewport.focus(selection)} title="Zoom to the selected tile or attachments">Focus selection</button>
      <button type="button" aria-pressed={viewport.panMode} onClick={() => viewport.setPanMode(!viewport.panMode)} title="Drag to pan the board">Pan</button>
      <span className="board-viewport-hint">Scroll to zoom · Space + drag to pan · Pinch to zoom</span>
    </div>
  );
}
