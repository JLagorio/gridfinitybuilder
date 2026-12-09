import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import Module from 'manifold-3d';
import type { Manifold, MeshData, Wasm } from '../src/lib/geometry/kernel';
import { meshBounds } from '../src/lib/geometry/kernel';
import { buildMesh } from '../src/lib/project';
import { checkPart } from '../src/lib/geometry/printcheck';
import { attachmentDef, type AttachmentLayout, type MountCtx } from '../src/lib/wall';
import { partBounds, printedSize, viewTurn } from '../src/lib/wall/mount';
import { attachmentUi } from '../src/lib/wall/ui';
import { TOWEL_BAR, TOWEL_GRIP, towelBarGeometry, towelGripGeometry, type TowelHolderOptions } from '../src/lib/wall/kinds/towelHolder';

let w: Wasm;
beforeAll(async () => {
  w = await Module();
  w.setup();
});

const CTX: MountCtx = { t: 5, slotW: 5.1, slotL: 15.3, pitch: 20, fit: 'normal', behind: 20 };

let live: Manifold[] = [];
const keep = (m: Manifold) => (live.push(m), m);
afterEach(() => {
  const all = new Set(live);
  live = [];
  for (const m of all) m.delete();
});

const toManifold = (mesh: MeshData) => keep(w.Manifold.ofMesh(new w.Mesh({ numProp: 3, vertProperties: mesh.positions, triVerts: mesh.indices })));
const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) =>
  keep(w.Manifold.cube([x1 - x0, y1 - y0, z1 - z0]).translate([x0, y0, z0]));
const overlap = (a: Manifold, b: Manifold) => keep(a.intersect(b)).volume();
/** A round bar along x, its axis at (y, z). */
const barAt = (x0: number, x1: number, r: number, y: number, z: number) =>
  keep(keep(keep(w.Manifold.cylinder(x1 - x0, r, r, 96)).rotate([0, 90, 0])).translate([x0, y, z]));

const def = () => attachmentDef('towelHolder')!;
const opts = (o: Partial<TowelHolderOptions> = {}) => def().sanitize(o) as TowelHolderOptions;

interface Built {
  o: TowelHolderOptions;
  layout: AttachmentLayout;
  mesh: MeshData;
  hung: Manifold;
}

function build(o: Partial<TowelHolderOptions> = {}): Built {
  const s = opts(o);
  const layout = def().layout(s, CTX);
  const mesh = buildMesh(w, { kind: 'attachment', key: 'towelHolder', type: 'towelHolder', opts: s, layout, ctx: CTX });
  const turned = keep(toManifold(mesh).rotate(viewTurn(layout.pose)));
  const bb = turned.boundingBox();
  const pb = partBounds(layout, CTX);
  const hung = keep(turned.translate([pb.x0 - bb.min[0], pb.y0 - bb.min[1], pb.z0 - bb.min[2]]));
  return { o: s, layout, mesh, hung };
}

function expectClean(b: Built, what: string) {
  const c = checkPart(w, b.mesh, { layer: 0.2 });
  expect(
    c.issues.filter((i) => i.severity === 'error' || i.kind === 'overhang'),
    what,
  ).toEqual([]);
  const mb = meshBounds(b.mesh);
  const want = printedSize(b.layout, CTX);
  expect(mb.max[0] - mb.min[0], what).toBeCloseTo(want.w, 1);
  expect(mb.max[1] - mb.min[1], what).toBeCloseTo(want.d, 1);
  expect(mb.max[2] - mb.min[2], what).toBeCloseTo(want.h, 1);
}

describe('dish towel holder: bar', () => {
  for (const o of [{}, { width: 300, rod: 20, reach: 60, height: 150, source: 'dowel' as const }, { width: 60, rod: 8, reach: 15, height: 25 }]) {
    it(`prints upright with no overhangs, as big as planned (${JSON.stringify(o)})`, () => {
      const b = build(o);
      expect(b.layout.pose).toBe('upright');
      expectClean(b, JSON.stringify(o));
    });
  }

  it('the bar sits in its pockets, clear of the arms, held by the lip in front and the stops outside', () => {
    const b = build();
    const g = towelBarGeometry(b.o);
    const W = b.layout.w;
    // The bar as it lies in use: across both pockets, short of the stops.
    expect(overlap(b.hung, barAt(TOWEL_BAR.stop + 0.5, W - TOWEL_BAR.stop - 0.5, g.r, g.y, g.z))).toBeLessThan(0.05);
    // Past the stops it hits them; pulled forward it hits the lips; it can't drop.
    expect(overlap(b.hung, barAt(0.5, W - 0.5, g.r, g.y, g.z))).toBeGreaterThan(1);
    expect(overlap(b.hung, barAt(TOWEL_BAR.stop + 0.5, W - TOWEL_BAR.stop - 0.5, g.r, g.y, g.z + 2))).toBeGreaterThan(1);
    expect(overlap(b.hung, barAt(TOWEL_BAR.stop + 0.5, W - TOWEL_BAR.stop - 0.5, g.r, g.y - 2, g.z))).toBeGreaterThan(1);
    // Lifted straight up it comes out.
    expect(overlap(b.hung, barAt(TOWEL_BAR.stop + 0.5, W - TOWEL_BAR.stop - 0.5, g.r, b.layout.h + g.r + 1, g.z))).toBeLessThan(0.05);
    // The towel's room between the arms is clear.
    expect(overlap(b.hung, box(TOWEL_BAR.arm + 0.1, 0, TOWEL_BAR.back + 0.1, W - TOWEL_BAR.arm - 0.1, b.layout.h, b.layout.depth + 1))).toBeLessThan(0.05);
    expect(W - 2 * TOWEL_BAR.arm).toBeCloseTo(b.o.width + 2 * TOWEL_BAR.side, 6);
  });

  it('height: a taller back hangs the bar further under the clips', () => {
    const low = build({ height: 120 }).layout;
    const high = build({ height: 60 }).layout;
    expect(low.h).toBe(120);
    expect(high.h).toBe(60);
    // The top clips stay at the top; the bar stays at the bottom.
    expect(low.h - low.anchor[1]).toBeCloseTo(high.h - high.anchor[1], 6);
    expect(low.mounts.length).toBeGreaterThan(high.mounts.filter((m) => m.kind === 'clip').length);
  });

  it('a printed bar prints alongside; a dowel goes on the parts list', () => {
    const printed = def().parts!(opts(), CTX);
    expect(printed).toHaveLength(1);
    expect(printed[0].w).toBeCloseTo(towelBarGeometry(opts()).length, 6);
    const pm = buildMesh(w, { kind: 'attachmentPart', key: 'bar', type: 'towelHolder', part: printed[0].spec, ctx: CTX });
    expect(checkPart(w, pm).ok).toBe(true);
    expect(def().hardware!(opts())).toEqual([]);
    expect(def().parts!(opts({ source: 'dowel' }), CTX)).toEqual([]);
    expect(def().hardware!(opts({ source: 'dowel', rod: 12 }))[0].item).toMatch(/Dowel ⌀12/);
  });

  it('notes, summary', () => {
    expect(def().notes!(opts(), CTX)).toEqual([]);
    expect(def().notes!(opts({ width: 300 }), CTX).join()).toMatch(/dowel/);
    expect(def().summary(opts())).toBe('Towel bar 170 mm');
  });
});

describe('dish towel holder: push-in grips', () => {
  for (const o of [{ style: 'grip' as const }, { style: 'grip' as const, count: 3, depth: 60, height: 100, gap: 2 }, { style: 'grip' as const, depth: 25, gap: 0.6 }]) {
    it(`prints upright with no overhangs, as big as planned (${JSON.stringify(o)})`, () => {
      const b = build(o);
      expect(b.layout.pose).toBe('upright');
      expectClean(b, JSON.stringify(o));
    });
  }

  it('each block is split top to bottom by a slit open at the front, the halves joined only at the back', () => {
    const b = build({ style: 'grip', count: 2 });
    const g = towelGripGeometry(b.o, CTX);
    for (let k = 0; k < 2; k++) {
      const cx = g.x0 + k * TOWEL_GRIP.pitch + TOWEL_GRIP.block / 2;
      // A thin sheet down the slit's centre at its straight front end: the funnel, clear top to bottom.
      expect(overlap(b.hung, box(cx - 0.2, -1, g.depth - TOWEL_GRIP.funnel + 0.1, cx + 0.2, b.layout.h + 1, g.depth + 1))).toBeLessThan(0.01);
      // Either side of the slit, the block is solid.
      expect(overlap(b.hung, box(cx - TOWEL_GRIP.block / 2 + 0.5, 0, g.depth - 8, cx - TOWEL_GRIP.swing - b.o.gap, b.layout.h, g.depth - 2))).toBeGreaterThan(100);
      expect(overlap(b.hung, box(cx + TOWEL_GRIP.swing + b.o.gap, 0, g.depth - 8, cx + TOWEL_GRIP.block / 2 - 0.5, b.layout.h, g.depth - 2))).toBeGreaterThan(100);
    }
  });

  it('a wider slit takes out more', () => {
    const thin = build({ style: 'grip', gap: 1 });
    const wide = build({ style: 'grip', gap: 3 });
    expect(thin.hung.volume() - wide.hung.volume()).toBeGreaterThan(50);
  });

  it('height and count size it', () => {
    const one = build({ style: 'grip', height: 40 }).layout;
    const three = build({ style: 'grip', count: 3, height: 90 }).layout;
    expect(one.h).toBe(40);
    expect(three.h).toBe(90);
    expect(three.w - one.w).toBeCloseTo(2 * TOWEL_GRIP.pitch, 6);
    expect(three.mounts.filter((m) => m.kind === 'clip').length).toBeGreaterThanOrEqual(3);
  });

  it('notes, summary', () => {
    expect(def().notes!(opts({ style: 'grip' }), CTX)).toEqual([]);
    expect(def().notes!(opts({ style: 'grip', gap: 0.6 }), CTX).join()).toMatch(/print closed/);
    expect(def().summary(opts({ style: 'grip', count: 3, height: 50 }))).toBe('3 towel grips 50 mm tall');
    expect(def().parts!(opts({ style: 'grip' }), CTX)).toEqual([]);
  });
});

describe('dish towel holder: the form', () => {
  it('is in the kitchen group, and hides what the other style uses', () => {
    const ui = attachmentUi('towelHolder')!;
    expect(ui.group).toBe('kitchen');
    const shown = (o: TowelHolderOptions) => ui.fields.filter((f) => !f.when || (f.when as (o: TowelHolderOptions) => boolean)(o)).map((f) => f.key);
    expect(shown(opts())).toEqual(expect.arrayContaining(['width', 'rod', 'reach', 'height']));
    expect(shown(opts())).not.toContain('gap');
    expect(shown(opts({ style: 'grip' }))).toEqual(expect.arrayContaining(['count', 'depth', 'gap', 'height']));
    expect(shown(opts({ style: 'grip' }))).not.toContain('rod');
  });
});
