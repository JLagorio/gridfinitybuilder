import { readFileSync } from 'node:fs';
import Module from 'manifold-3d';
import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_BIN, binCells, binSize, binTotalHeight, buildBin, sanitizeBin, type BinOptions } from '../src/lib/geometry/bin';
import { activeContainer } from '../src/lib/geometry/containers';
import { PILL, pillLayout, sanitizePillBox } from '../src/lib/geometry/containers/pillBox';
import { meshBounds, Scope, type Manifold, type MeshData, type Wasm } from '../src/lib/geometry/kernel';
import { registerFont } from '../src/lib/geometry/text';
import { DEFAULT_PROJECT, planJob } from '../src/lib/project';

let w: Wasm;
beforeAll(async () => {
  w = await Module();
  w.setup();
  const font = readFileSync('public/fonts/RobotoCondensed-Bold.ttf');
  registerFont(font.buffer.slice(font.byteOffset, font.byteOffset + font.byteLength));
});

function pillBox(unitsX: number, unitsY: number, heightUnits: number, own: Record<string, unknown> = {}) {
  return sanitizeBin({ ...DEFAULT_BIN, unitsX, unitsY, heightUnits, container: 'pillBox', containers: { pillBox: own } } as BinOptions);
}

function geometry(bin: BinOptions, s: Scope) {
  const c = activeContainer(bin);
  expect(c?.def.kind).toBe('pillBox');
  const { def, opts } = c!;
  const cells = binCells(bin);
  const size = binSize(bin, cells);
  const solid = (mesh: MeshData) => s.t(w.Manifold.ofMesh(new w.Mesh({ numProp: 3, vertProperties: mesh.positions, triVerts: mesh.indices })));
  const body = solid(buildBin(w, bin, cells));
  expect(body.status()).toBe('NoError');
  expect(body.decompose().map((v) => s.t(v))).toHaveLength(1);
  const parts = def.parts!(bin, opts, cells).map((part) => {
    const mesh = def.buildPart!(w, part.spec);
    const { min, max } = meshBounds(mesh);
    for (let i = 0; i < 3; i++) {
      expect(min[i]).toBeCloseTo(0, 3);
      expect(max[i]).toBeCloseTo([part.w, part.d, part.h][i], 3);
    }
    const a = part.assembled!;
    const placed: Manifold = s.t(solid(mesh).translate([a.x - size.w / 2, a.y - size.d / 2, a.z]));
    expect(placed.status()).toBe('NoError');
    return { ...part, placed };
  });
  return { body, parts, size };
}

const overlap = (s: Scope, a: Manifold, b: Manifold) => s.t(a.intersect(b)).volume();

describe('pill containers', () => {
  it('is as tall as its height units, lid included, and grows when too short', () => {
    for (const u of [3, 5, 8]) expect(binTotalHeight(pillBox(1, 1, u))).toBe(7 * u);
    const short = pillBox(1, 1, 2);
    expect(binTotalHeight(short)).toBeGreaterThan(14);
    const s = new Scope();
    try {
      const { body, parts } = geometry(pillBox(1, 2, 5), s);
      expect(meshBounds(buildBin(w, pillBox(1, 2, 5))).max[2]).toBeCloseTo(35, 3);
      // The lid's top sits just under the rim.
      const lid = parts.find((p) => p.slot === 'pillLid')!;
      const b = lid.placed.boundingBox();
      expect(b.max[2]).toBeCloseTo(35 - PILL.lid.top, 3);
      expect(body.volume()).toBeGreaterThan(1000);
    } finally {
      s.dispose();
    }
  });

  it('slides the lid out of the front, and the keeper stops it lifting off', () => {
    const s = new Scope();
    try {
      const { body, parts } = geometry(pillBox(1, 2, 5, { click: false }), s);
      const lid = parts.find((p) => p.slot === 'pillLid')!.placed;
      for (const shift of [0, -5, -30, -90]) expect(overlap(s, body, s.t(lid.translate([0, shift, 0])))).toBeLessThan(0.001);
      expect(overlap(s, body, s.t(lid.translate([0, 0, 0.8])))).toBeGreaterThan(1);
      // The back wall stops it.
      expect(overlap(s, body, s.t(lid.translate([0, 1, 0])))).toBeGreaterThan(0.1);
    } finally {
      s.dispose();
    }
  });

  it('clicks shut: the bump sits in the lid’s pocket, crosses the tooth, then runs in the channel', () => {
    const s = new Scope();
    try {
      const { body, parts } = geometry(pillBox(1, 1, 4, { click: true }), s);
      const lid = parts.find((p) => p.slot === 'pillLid')!.placed;
      expect(overlap(s, body, lid)).toBeLessThan(0.001);
      // Over the tooth the lid has to ride up a little.
      const B = PILL.bump;
      expect(overlap(s, body, s.t(lid.translate([0, -(B.run + B.play + B.tooth / 2 + 0.5), 0])))).toBeGreaterThan(0.01);
      // Past it, the bump runs free in the channel.
      expect(overlap(s, body, s.t(lid.translate([0, -12, 0])))).toBeLessThan(0.001);
    } finally {
      s.dispose();
    }
  });

  it('holds the label card in a dovetail that the back wall closes when the lid is shut', () => {
    const s = new Scope();
    try {
      const { body, parts } = geometry(pillBox(1, 2, 5, { labelText: 'Vitamin D\n2000 IU' }), s);
      const lid = parts.find((p) => p.slot === 'pillLid')!.placed;
      const card = parts.find((p) => p.slot === 'pillLabel')!;
      expect(card.kind).toBe('label');
      expect(card.name).toContain('Vitamin D 2000 IU');
      expect(card.h).toBeCloseTo(PILL.label.depth - PILL.label.thickPlay + PILL.label.raise, 3);
      expect(overlap(s, lid, card.placed)).toBeLessThan(0.001);
      expect(overlap(s, body, card.placed)).toBeLessThan(0.001);
      // Can't lift out of the dovetail; can slide out the back of the lid, but not past the back wall while shut.
      expect(overlap(s, lid, s.t(card.placed.translate([0, 0, 0.6])))).toBeGreaterThan(1);
      expect(overlap(s, lid, s.t(card.placed.translate([0, 80, 0])))).toBeLessThan(0.001);
      expect(overlap(s, body, s.t(card.placed.translate([0, 1, 0])))).toBeGreaterThan(0.01);
      // The raised text stays under the rim.
      expect(card.placed.boundingBox().max[2]).toBeLessThanOrEqual(35 + 1e-6);
    } finally {
      s.dispose();
    }
  });

  it('builds compartments, text along the lid, flat bases and half-grid sizes as single solids', () => {
    const s = new Scope();
    try {
      for (const bin of [
        pillBox(3, 1, 4, { cols: 7, rows: 1, labelText: 'S M T W T F S' }),
        pillBox(1, 2, 6, { cols: 1, rows: 3, textDir: 'along', labelText: 'Morning', labelStyle: 'engraved' }),
        sanitizeBin({ ...pillBox(1, 1, 3), base: 'flat' }),
        pillBox(1, 1, 3, { scoops: false, click: false }),
      ]) {
        const { parts } = geometry(bin, s);
        expect(parts.map((p) => p.slot)).toEqual(['pillLid', 'pillLabel']);
        for (const p of parts) expect(p.placed.decompose().map((v) => s.t(v))).toHaveLength(1);
      }
      // A week fits in 2 units; more than PILL.maxDiv is capped, and narrow boxes take what fits.
      expect(pillLayout(pillBox(2, 1, 4), sanitizePillBox({ cols: 7 })).cols).toHaveLength(7);
      expect(pillLayout(pillBox(3, 1, 4), sanitizePillBox({ cols: 12 })).cols).toHaveLength(PILL.maxDiv);
      expect(pillLayout(pillBox(1, 1, 4), sanitizePillBox({ cols: 7 })).cols).toHaveLength(4);
    } finally {
      s.dispose();
    }
  });

  it('plans the box, its lid and its card as printed parts', () => {
    const bin = pillBox(1, 1, 4, { labelText: 'Ibuprofen' });
    const job = planJob({ ...DEFAULT_PROJECT, bins: [{ id: 'p1', x: 0, y: 0, opts: bin }] });
    const names = Object.values(job.parts).map((p) => `${p.kind}:${p.name}`);
    expect(names.some((n) => n.startsWith('lid:') && n.includes('Sliding lid'))).toBe(true);
    expect(names.some((n) => n.startsWith('label:') && n.includes('Ibuprofen'))).toBe(true);
  });
});
