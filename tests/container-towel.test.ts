import { beforeAll, describe, expect, it } from 'vitest';
import Module from 'manifold-3d';
import type { Manifold, MeshData, Wasm } from '../src/lib/geometry/kernel';
import { meshBounds } from '../src/lib/geometry/kernel';
import { DEFAULT_BIN, binCells, binKey, binLabel, binSize, binTotalHeight, buildBin, sanitizeBin, type BinOptions } from '../src/lib/geometry/bin';
import { activeContainer } from '../src/lib/geometry/containers';
import { DEFAULT_TOWEL, TOWEL, TOWEL_CONTAINER, sanitizeTowel, towelLayout, type TowelOptions } from '../src/lib/geometry/containers/towel';
import { checkPart } from '../src/lib/geometry/printcheck';

let w: Wasm;
beforeAll(async () => {
  w = await Module();
  w.setup();
});

const solid = (m: MeshData): Manifold => w.Manifold.ofMesh(new w.Mesh({ numProp: 3, vertProperties: m.positions, triVerts: m.indices }));

const asTowel = (o: Partial<TowelOptions> = {}, more: Partial<BinOptions> = {}) =>
  sanitizeBin({ ...DEFAULT_BIN, unitsX: 3, unitsY: 2, heightUnits: 6, container: 'towel', containers: { towel: o }, ...more });
const opts = (b: BinOptions) => activeContainer(b)!.opts as TowelOptions;

/** Volume a solid shares with a box (frees what it makes). */
function inBox(m: Manifold, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number {
  const box = w.Manifold.cube([x1 - x0, y1 - y0, z1 - z0]).translate([x0, y0, z0]);
  const i = m.intersect(box);
  try {
    return i.volume();
  } finally {
    i.delete();
    box.delete();
  }
}

/** A roll lying along y (or x) through (c, zc), radius r, as long as `len`. */
function roll(c: number, zc: number, r: number, len: number, along: 'y' | 'x'): Manifold {
  const cyl = w.Manifold.cylinder(len, r, r, 96);
  const turned = along === 'y' ? cyl.rotate([90, 0, 0]).translate([c, len / 2, zc]) : cyl.rotate([0, 90, 0]).translate([-len / 2, c, zc]);
  cyl.delete();
  return turned;
}

describe('towel holder', () => {
  it('builds valid single bodies on the Gridfinity grid, for several sizes and both styles', () => {
    const cases: [Partial<BinOptions>, Partial<TowelOptions>][] = [
      [{}, {}],
      [{ unitsX: 1, unitsY: 1, heightUnits: 4 }, {}],
      [{ unitsX: 4, unitsY: 3, heightUnits: 8, holes: 'magnets' }, { diameter: 70, direction: 'width', lip: true }],
      [{}, { style: 'folded' }],
      [{ unitsX: 2, unitsY: 4, heightUnits: 10, base: 'flat' }, { style: 'folded', slot: 15, dividerHeight: 100, lip: true, direction: 'width' }],
    ];
    for (const [more, o] of cases) {
      const b = asTowel(o, more);
      const m = buildBin(w, b);
      const sol = solid(m);
      expect(sol.status(), JSON.stringify(o)).toBe('NoError');
      expect(sol.decompose().length, JSON.stringify(o)).toBe(1);
      sol.delete();
      const bb = meshBounds(m);
      const { w: W, d: D } = binSize(b);
      // Its footprint is the bin's, on its cells, as tall as the bin.
      expect(bb.max[0] - bb.min[0]).toBeCloseTo(W, 2);
      expect(bb.max[1] - bb.min[1]).toBeCloseTo(D, 2);
      expect(bb.max[2]).toBeCloseTo(binTotalHeight(b), 3);
      // Prints without support.
      const c = checkPart(w, m, { layer: 0.2 });
      expect(
        c.issues.filter((i) => i.severity === 'error' || i.kind === 'overhang'),
        JSON.stringify(o),
      ).toEqual([]);
    }
  });

  it('height is the bin’s own: more units, a taller holder', () => {
    expect(binTotalHeight(asTowel({}, { heightUnits: 4 }))).toBe(28);
    expect(binTotalHeight(asTowel({}, { heightUnits: 9 }))).toBe(63);
    expect(binTotalHeight(asTowel({ lip: true }, { heightUnits: 6 }))).toBeGreaterThan(42);
  });

  for (const direction of ['depth', 'width'] as const) {
    it(`rolled (${direction}): each roll sits in its cradle, clear of the bin, held apart by the ribs`, () => {
      const b = asTowel({ diameter: 50, direction });
      const o = opts(b);
      const L = towelLayout(b, o, binCells(b));
      expect(L.rolls.length).toBe(direction === 'depth' ? 2 : 1);
      const body = solid(buildBin(w, b));
      const along = direction === 'depth' ? 'y' : 'x';
      for (const c of L.rolls) {
        const r = roll(c, L.zRoll, o.diameter / 2 - 0.05, L.along - 0.5, along);
        expect(body.intersect(r).volume()).toBeLessThan(0.01);
        r.delete();
        // Moved across, it runs into the rib's side.
        const pushed = roll(c + 6, L.zRoll, o.diameter / 2 - 0.05, L.along - 0.5, along);
        expect(body.intersect(pushed).volume()).toBeGreaterThan(1);
        pushed.delete();
      }
      // The ribs: at least one near each end.
      expect(L.ribs.length).toBeGreaterThanOrEqual(2);
      body.delete();
    });
  }

  it('rolled: rolls taller than the bin are noted and count for the drawer', () => {
    const low = asTowel({ diameter: 80 }, { heightUnits: 4 });
    const L = towelLayout(low, opts(low), binCells(low));
    expect(L.above).toBeGreaterThan(0);
    expect(TOWEL_CONTAINER.closedHeight!(low, opts(low))).toBeCloseTo(binTotalHeight(low) + L.above, 6);
    expect(TOWEL_CONTAINER.notes!(low, opts(low), binCells(low)).join()).toMatch(/above the bin/);
    const tall = asTowel({ diameter: 50 }, { heightUnits: 10 });
    expect(TOWEL_CONTAINER.notes!(tall, opts(tall), binCells(tall))).toEqual([]);
  });

  it('folded: dividers make slots the towel’s thickness, lower than the walls', () => {
    const b = asTowel({ style: 'folded', slot: 25, dividerHeight: 70 });
    const o = opts(b);
    const L = towelLayout(b, o, binCells(b));
    expect(L.slotWidth).toBeGreaterThanOrEqual(25);
    expect(L.slotWidth).toBeLessThan(25 + 25 + TOWEL.divider);
    expect(L.dividers.length + 1).toBe(Math.floor((L.across + TOWEL.divider) / (25 + TOWEL.divider)));
    expect(L.zTop).toBeCloseTo(L.floorTop + 0.7 * (L.H - L.floorTop), 6);
    const body = solid(buildBin(w, b));
    // Between two dividers it's clear from the floor up; a divider stands there, and stops at its height.
    const x = L.dividers[0];
    const s0 = -L.across / 2;
    expect(inBox(body, s0 + 1, -10, L.floorTop + 0.1, x - TOWEL.divider / 2 - 0.1, 10, L.H)).toBeLessThan(0.01);
    expect(inBox(body, x - 0.5, -10, L.floorTop + 0.1, x + 0.5, 10, L.zTop - 0.1)).toBeGreaterThan(10);
    expect(inBox(body, x - 0.5, -10, L.zTop + 0.1, x + 0.5, 10, L.H)).toBeLessThan(0.01);
    body.delete();
  });

  it('cleans its options, changes its key with every option, and names itself', () => {
    expect(sanitizeTowel(undefined)).toEqual(DEFAULT_TOWEL);
    expect(sanitizeTowel({ diameter: 1000, slot: -4, dividerHeight: 5, style: 'x', direction: 'up' })).toEqual({
      ...DEFAULT_TOWEL,
      diameter: TOWEL.maxDiameter,
      slot: TOWEL.minSlot,
      dividerHeight: TOWEL.minDividerHeight,
    });
    const base = binKey(asTowel());
    for (const o of [{ diameter: 60 }, { direction: 'width' as const }, { lip: true }, { style: 'folded' as const }]) expect(binKey(asTowel(o))).not.toBe(base);
    expect(binKey(asTowel({ style: 'folded', slot: 20 }))).not.toBe(binKey(asTowel({ style: 'folded', slot: 30 })));
    expect(binLabel(asTowel())).toBe('3×2×6u towel holder 2 rolled towels');
    expect(binLabel(asTowel({ style: 'folded', slot: 25 }))).toMatch(/folded towels/);
  });
});
