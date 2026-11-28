/** Loaded only when creating standalone bins, with the planners their mounts need. */
import { DEFAULT_BIN } from '../lib/geometry/bin';
import { DEFAULT_SKADIS } from '../lib/geometry/skadisOptions';
import { DEFAULT_DRAWER } from '../lib/layout/drawer';
import { fitsBed, usableBeds } from '../lib/bedfit';
import { planJob } from '../lib/project';
import { standaloneName, standaloneWall, type StandaloneSystem } from '../lib/standalone';
import { BIN_DEFAULTS } from '../lib/wall/kinds/bin';
import { printedSize } from '../lib/wall/mount';
import { attachmentLayout, type WallBoard } from '../lib/wall/plan';
import '../lib/gridBoardPlan';
import '../lib/skadisBoardPlan';
import { clearPrintPieces } from './printPieces';
import { oneStep } from './oneStep';
import { projectOf, useStore } from './store';
import { addAttachment, setAttachmentOpts } from './wall';

/** Keep the first body on a small printer while retaining its system's full-size mounts. */
function starterWallBin(board: WallBoard) {
  const beds = usableBeds(useStore.getState().setup);
  for (let scale = 10; scale >= 2; scale--) {
    const opts = { ...BIN_DEFAULTS, width: Math.max(20, 8 * scale), height: Math.max(25, 6 * scale), depth: Math.max(15, 5 * scale) };
    const layout = attachmentLayout({ type: 'bin', opts }, board.ctx)!;
    const size = printedSize(layout.layout, board.ctx);
    if (fitsBed(size.w, size.d, size.h, beds)) return opts;
  }
  throw new Error('This printer is too small for a bin with these mounts. Choose a larger printer, or create the project without a first bin.');
}

/** Configure a fresh, empty drawer. Its board is a placement guide, never an export. */
export function configureStandalone(system: StandaloneSystem, first = true) {
  const s = useStore.getState();
  s.renameDrawer(s.activeDrawerId, standaloneName(system));
  s.setDrawer({
    ...DEFAULT_DRAWER,
    mode: 'grid', gridX: 6, gridY: 5, height: 0, halfGrid: undefined,
    haveBaseplate: true,
    enclosure: system === 'gridfinity' ? undefined : system,
    ...(system === 'skadis' ? { skadis: { ...DEFAULT_SKADIS, width: 400, height: 300 } } : {}),
    ...(system === 'opengrid' ? { opengrid: { cols: 12, rows: 8 } } : {}),
    ...(system === 'multiboard' ? { multiboard: { cols: 12, rows: 8 } } : {}),
  });
  if (system === 'wall') s.setBaseplate({ magnets: true });
  s.setInclude({ bins: true });
  s.setPrintScope('active');
  s.setUI({ selectedBinId: null, selectedAttachment: null, selectedAttachments: [], tab: 'bins', plate: -1 });
  useStore.setState({ onlyChanged: false });
  if (!first) { clearPrintPieces(); return; }
  if (standaloneWall(system)) {
    const wall = planJob(projectOf(useStore.getState())).drawers[0]?.enclosure?.wall;
    if (!wall) throw new Error('The attachment system could not be loaded. Please try again.');
    const opts = starterWallBin(wall.board);
    const id = addAttachment('bin', wall.board, wall.placed);
    if (!id) throw new Error('The attachment system could not be loaded. Please try again.');
    setAttachmentOpts(id, opts);
  } else {
    s.setNewBin({ ...DEFAULT_BIN, container: undefined, containers: undefined, colour: undefined, fitClearance: undefined, ...(system === 'wall' ? { holes: 'magnets' } : {}) });
    s.addBin(0, 0, 2, 2);
  }
  clearPrintPieces();
}

/** Add to the current project without replacing any existing drawer or project. */
export function createStandaloneDrawer(system: StandaloneSystem) {
  return oneStep(() => {
    const before = useStore.getState();
    try {
      const id = before.addDrawer(standaloneName(system), { haveBaseplate: true });
      configureStandalone(system);
      return id;
    } catch (error) {
      useStore.setState(before, true);
      throw error;
    }
  });
}
