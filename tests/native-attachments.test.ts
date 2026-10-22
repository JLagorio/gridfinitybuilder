import { beforeAll, describe, expect, it } from 'vitest';
import Module from 'manifold-3d';
import { Scope, meshBounds, type Wasm } from '../src/lib/geometry/kernel';
import { checkPart, meshTopology } from '../src/lib/geometry/printcheck';
import { DEFAULT_BASEPLATE } from '../src/lib/geometry/baseplate';
import { DEFAULT_DRAWER } from '../src/lib/layout/drawer';
import { DEFAULT_SETUP } from '../src/lib/layout/plan';
import { buildMesh, planPrint, type NamedDrawer } from '../src/lib/project';
import { sanitizeOpenGrid, buildOpenGridTile, planOpenGrid, openGridTileSpecs } from '../src/lib/geometry/opengrid';
import { sanitizeMultiboard, buildMultiboardTile, planMultiboard, multiboardTileSpecs } from '../src/lib/geometry/multiboard';
import { attachmentDefs, type MountCtx } from '../src/lib/wall';
import { mountBox, printedSize } from '../src/lib/wall/mount';
import { nativeMountSolid, nativeSnap } from '../src/lib/wall/nativeMount';
import { setGridBoardBuilders } from '../src/lib/gridBoards';
import * as gridBuild from '../src/lib/geometry/gridBoardBuild';
import '../src/lib/gridBoardPlan';
import { cleanEnclosure } from '../src/lib/enclosureOptions';

let w: Wasm;
beforeAll(async () => { w = await Module(); w.setup(); setGridBoardBuilders(gridBuild); });

const drawer = (kind: 'opengrid' | 'multiboard'): NamedDrawer => ({
  id: 'wall', name: kind,
  drawer: { ...DEFAULT_DRAWER, enclosure: kind, opengrid: sanitizeOpenGrid({}), multiboard: sanitizeMultiboard({}), attachments: [
    { id: 'hook', type: 'hook', opts: {}, x: kind === 'opengrid' ? 42 : 37.5, y: kind === 'opengrid' ? 70 : 62.5 },
  ] },
  baseplate: DEFAULT_BASEPLATE, bins: [],
});
const plan = (d: NamedDrawer) => planPrint([d], DEFAULT_SETUP, { baseplate: true, bins: true });
const context = (kind: 'opengrid' | 'multiboard') => plan(drawer(kind)).drawers[0].enclosure!.wall!.board.ctx;

describe.each(['opengrid', 'multiboard'] as const)('%s native attachments', (kind) => {
  it('places on native centres, includes attachment plates and saves all attachment data', () => {
    const d = drawer(kind);
    const job = plan(d);
    const wall = job.drawers[0].enclosure!.wall!;
    expect(wall.board.ctx.native?.kind).toBe(kind);
    expect(wall.placed).toHaveLength(1);
    expect(wall.placed[0].ok).toBe(true);
    const key = Object.keys(job.parts).find((k) => job.parts[k].attachment === 'hook')!;
    expect(key).toBeTruthy();
    expect(job.plates.some((p) => p.placements.some((i) => i.key === key))).toBe(true);
    const restored = cleanEnclosure(JSON.parse(JSON.stringify(d.drawer)));
    expect(restored.attachments).toEqual(d.drawer.attachments);
    const attachmentsOnly = planPrint([{ ...d, drawer: { ...d.drawer, haveBaseplate: true } }], DEFAULT_SETUP, { baseplate: false, bins: true });
    expect(Object.values(attachmentsOnly.parts).filter((p) => p.kind === 'attachment')).toHaveLength(1);
  });

  it('generates distinct native fit tabs and never adds Skådis locks or T-nuts', () => {
    const d = drawer(kind);
    d.drawer.attachments = [{ id: 'fit', type: 'fitTest', opts: { steps: 5, gauge: true }, x: 42, y: 70, lock: true, bolt: 'm4' }];
    const job = plan(d);
    const parts = Object.values(job.parts).filter((p) => p.kind === 'attachment');
    expect(parts).toHaveLength(3);
    const widths = new Set<number>();
    for (const p of parts) {
      const mesh = buildMesh(w, job.meshes[p.meshKey]);
      expect(checkPart(w, mesh).issues.filter((i) => i.severity === 'error')).toEqual([]);
      widths.add(meshTopology(mesh).volume);
    }
    expect(widths.size).toBe(3);
    expect(job.drawers[0].enclosure!.wall!.placed[0].lock).toBeUndefined();
    expect(job.drawers[0].enclosure!.wall!.placed[0].extras?.bolts).toBeUndefined();
  });

  it('each catalog body has a single closed native-mount mesh with its planned bounds', () => {
    const ctx = context(kind);
    for (const def of attachmentDefs()) {
      // Imported bodies and traced profiles require user-provided source geometry.
      if (['model', 'shadowBoard', 'toolCradle', 'custom'].includes(def.type)) continue;
      const opts = def.sanitize(def.defaults);
      const layout = def.layout(opts, ctx);
      const mesh = buildMesh(w, { kind: 'attachment', key: def.type, type: def.type, opts, layout, ctx });
      const t = meshTopology(mesh);
      if (['hook', 'bin', 'cup', 'shelf', 'fitTest', 'gridShelf'].includes(def.type))
        expect(checkPart(w, mesh).issues.filter((i) => i.severity === 'error'), def.type).toEqual([]);
      expect(t.openEdges, def.type).toBe(0);
      expect(t.badEdges, def.type).toBe(0);
      expect(t.volume, def.type).toBeGreaterThan(0);
      expect(t.components.length, def.type).toBe(1);
      const b = meshBounds(mesh), size = printedSize(layout, ctx);
      expect(b.max[0] - b.min[0], `${def.type} width`).toBeCloseTo(size.w, 1);
      expect(b.max[1] - b.min[1], `${def.type} depth`).toBeCloseTo(size.d, 1);
      expect(b.max[2] - b.min[2], `${def.type} height`).toBeCloseTo(size.h, 1);
    }
  });

  it('the installed snap stays within board thickness and clear of the board solid', () => {
    const ctx = context(kind);
    const og = sanitizeOpenGrid({ cols: 2, rows: 2, screws: 'none', connectors: false });
    const mb = sanitizeMultiboard({ cols: 2, rows: 2, screws: 'none' });
    const boardMesh = kind === 'opengrid'
      ? buildOpenGridTile(w, openGridTileSpecs(planOpenGrid(og, [{ w: 200, d: 200 }]), og)[0])
      : buildMultiboardTile(w, multiboardTileSpecs(planMultiboard(mb, [{ w: 200, d: 200 }]), mb)[0]);
    const scope = new Scope();
    try {
      const board = scope.t(w.Manifold.ofMesh(new w.Mesh({ numProp: 3, vertProperties: boardMesh.positions, triVerts: boardMesh.indices })));
      for (const fit of ['snug', 'normal', 'loose'] as const) {
        const c: MountCtx = { ...ctx, fit };
        const solid = nativeMountSolid(w, scope, [ctx.pitch, ctx.pitch], c, 'clip', 'upright');
        expect(solid.status()).toBe('NoError');
        const installed = scope.t(solid.translate([0, 0, ctx.t]));
        const interference = scope.t(installed.intersect(board));
        expect(interference.volume(), `${fit} interference`).toBeLessThan(0.02);
        expect(installed.boundingBox().min[2]).toBeGreaterThanOrEqual(0);
        expect(nativeSnap(c).proud).toBeGreaterThan(0);
        expect(-mountBox('clip', [0, 0], c).z0).toBeLessThanOrEqual(ctx.t);
      }
    } finally { scope.dispose(); }
  });
});
