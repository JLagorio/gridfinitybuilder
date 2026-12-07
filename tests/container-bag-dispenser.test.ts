import { readFileSync } from 'node:fs';
import Module from 'manifold-3d';
import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_BIN, binCells, binSize, binTotalHeight, buildBin, sanitizeBin, type BinOptions } from '../src/lib/geometry/bin';
import { activeContainer } from '../src/lib/geometry/containers';
import { meshBounds, Scope, type MeshData, type Wasm } from '../src/lib/geometry/kernel';
import { registerFont } from '../src/lib/geometry/text';
import { boxAt } from '../src/lib/geometry/shapes';
import { DEFAULT_PROJECT, buildMesh, planJob } from '../src/lib/project';
import { calibrationKey } from '../src/lib/printProfiles';
import { DEFAULT_SETUP } from '../src/lib/layout/plan';

let w: Wasm;
beforeAll(async () => {
  w = await Module();
  w.setup();
  const font = readFileSync('public/fonts/RobotoCondensed-Bold.ttf');
  registerFont(font.buffer.slice(font.byteOffset, font.byteOffset + font.byteLength));
});

function dispenser(bagSize: string, heightMm: number, reducedFilament = true, rotated = false) {
  const length = bagSize === 'gallon' ? 7 : 5;
  return sanitizeBin({
    ...DEFAULT_BIN, unitsX: rotated ? 2 : length, unitsY: rotated ? length : 2,
    container: 'bagDispenser', containers: { bagDispenser: { bagSize, heightMm, reducedFilament } },
  } as BinOptions);
}

function geometry(bin: BinOptions, s: Scope) {
  const c = activeContainer(bin);
  expect(c?.def.kind).toBe('bagDispenser');
  const { def, opts } = c!;
  const cells = binCells(bin);
  const size = binSize(bin, cells);
  const solid = (mesh: MeshData) => s.t(w.Manifold.ofMesh(new w.Mesh({ numProp: 3, vertProperties: mesh.positions, triVerts: mesh.indices })));
  const body = solid(buildBin(w, bin, cells));
  const parts = def.parts!(bin, opts, cells).map((part) => {
    const mesh = def.buildPart!(w, part.spec);
    const { min, max } = meshBounds(mesh);
    for (let i = 0; i < 3; i++) {
      expect(min[i]).toBeCloseTo(0, 4);
      expect(max[i]).toBeCloseTo([part.w, part.d, part.h][i], 4);
    }
    const a = part.assembled!;
    const placed = s.t(solid(mesh).translate([a.x - size.w / 2, a.y - size.d / 2, a.z]));
    expect(placed.status()).toBe('NoError');
    expect(placed.decompose().map(v => s.t(v))).toHaveLength(1);
    return { ...part, placed };
  });
  expect(body.status()).toBe('NoError');
  expect(body.decompose().map(v => s.t(v))).toHaveLength(1);
  return { body, parts };
}

describe('zip bag dispensers', () => {
  it('uses the selected overall millimeter height, including fractional drawer clearances', () => {
    for (const h of [28, 58.35, 69.75, 94.75, 210]) {
      const bin = dispenser('snack', h);
      expect(binTotalHeight(bin)).toBe(h);
      expect(meshBounds(buildBin(w, bin)).max).toEqual([104.75, 41.75, expect.closeTo(h, 4)]);
    }
  });

  it('lets the marked lid slide out lengthwise while the side rails catch an upward pull', () => {
    const s = new Scope();
    try {
      const expected = new Set<number>();
      for (const bag of ['snack', 'sandwich', 'quart']) {
        const { body, parts: [lid] } = geometry(dispenser(bag, 58.35), s);
        expect(lid.w).toBeCloseTo(205.9);
        expect(lid.d).toBeCloseTo(81);
        expect(lid.h).toBe(4);
        expected.add(Math.round(lid.placed.volume()));
        for (const shift of [0, -5, -45, -130]) {
          expect(s.t(body.intersect(s.t(lid.placed.translate([shift, 0, 0])))).volume()).toBeLessThan(0.001);
        }
        expect(s.t(body.intersect(s.t(lid.placed.translate([0, 0, 2])))).volume()).toBeGreaterThan(5);
        const hand = s.t(boxAt(w, -30, -23, 48, 30, 23, 60));
        expect(s.t(lid.placed.intersect(hand)).volume()).toBe(0);
      }
      expect(expected.size).toBe(3);
    } finally { s.dispose(); }
  });

  it('connects gallon body and lid halves with interlocking joints and fits each part on a 256 mm bed', () => {
    for (const rotated of [false, true]) {
      const s = new Scope();
      try {
        const bin = dispenser('gallon', 94.75, true, rotated);
        const { body, parts } = geometry(bin, s);
        const other = parts.filter(p => p.kind === 'bin');
        const lids = parts.filter(p => p.kind === 'lid');
        expect(other).toHaveLength(1);
        expect(lids).toHaveLength(2);
        const c = activeContainer(bin)!;
        const declared = c.def.bodyPrintSize!(bin, c.opts, binCells(bin));
        const bb = body.boundingBox();
        expect(bb.max[0] - bb.min[0]).toBeCloseTo(declared.w, 4);
        expect(bb.max[1] - bb.min[1]).toBeCloseTo(declared.d, 4);
        expect([declared, ...parts].every(p => Math.max(p.w, p.d) < 256)).toBe(true);
        for (const [left, right] of [[body, other[0].placed], [lids[0].placed, lids[1].placed]]) {
          expect(s.t(left.intersect(right)).volume()).toBeLessThan(0.001);
          // A tongue with a wider head locks against the socket on horizontal withdrawal.
          const pulled = s.t(left.translate(rotated ? [0, -2, 0] : [-2, 0, 0]));
          expect(s.t(pulled.intersect(right)).volume()).toBeGreaterThan(0.05);
        }
        const whole = s.t(body.add(other[0].placed));
        for (const lid of lids) expect(s.t(whole.intersect(lid.placed)).volume()).toBeLessThan(0.001);
      } finally { s.dispose(); }
    }
  });

  it('opens the feet only for the reduced-filament floor', () => {
    const s = new Scope();
    try {
      const probe = s.t(boxAt(w, -3, 18, -1, 3, 24, 11));
      for (const reduced of [true, false]) {
        const { body } = geometry(dispenser('quart', 69.75, reduced), s);
        const volume = s.t(body.intersect(probe)).volume();
        if (reduced) expect(volume).toBe(0);
        else expect(volume).toBeGreaterThan(100);
      }
    } finally { s.dispose(); }
  });

  it('rebuilds both gallon feet for a printer fit adjustment and reuses the same lids', () => {
    const project = { ...DEFAULT_PROJECT, bins: [{ id: 'g', x: 0, y: 0, opts: dispenser('gallon', 69.75) }] };
    const before = planJob(project);
    const after = planJob({ ...project, setup: {
      ...DEFAULT_SETUP, calibrations: { [calibrationKey(DEFAULT_SETUP)]: { clearance: 0.15, result: 'fits', updatedAt: 1 } },
    } });
    const floorWidth = (m: MeshData) => {
      const ys: number[] = [];
      for (let i = 0; i < m.positions.length; i += 3) if (Math.abs(m.positions[i + 2]) < 0.001) ys.push(m.positions[i + 1]);
      return Math.max(...ys) - Math.min(...ys);
    };
    for (const key of ['bin:g', 'bagBody:g:1']) {
      const oldKey = before.parts[key].meshKey;
      const newKey = after.parts[key].meshKey;
      expect(newKey).not.toBe(oldKey);
      expect(floorWidth(buildMesh(w, before.meshes[oldKey])) - floorWidth(buildMesh(w, after.meshes[newKey]))).toBeCloseTo(0.3, 4);
    }
    for (const key of ['bagLid:g:0', 'bagLid:g:1']) expect(after.parts[key].meshKey).toBe(before.parts[key].meshKey);
  });
});
