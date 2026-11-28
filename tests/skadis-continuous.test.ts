import { describe, expect, it, beforeAll } from 'vitest';
import Module from 'manifold-3d';
import { NEW_SKADIS, DEFAULT_SKADIS, sanitizeSkadis, planSkadis, boardSlots, skadisTileSpecs, buildSkadisTile, plannedSkadis, patternSlot, tileBounds, type SkadisCell } from '../src/lib/geometry/skadis';
import type { MeshData, Wasm } from '../src/lib/geometry/kernel';
import '../src/lib/geometry/skadisTiles';
import { fitsAt, slotKeys } from '../src/lib/wall/board';
import { checkPart } from '../src/lib/geometry/printcheck';

const areas = [{ w: 236, d: 236 }];
const cells: SkadisCell[] = [[0, 0], [1, 0], [-1, 1], [0, 1], [1, 1], [0, -1], [1, -1]];
const options = (tiles: SkadisCell[] = cells) => sanitizeSkadis({ ...NEW_SKADIS, shape: 'hex', continuous: true, tiles });
let w: Wasm;
beforeAll(async () => { w = await Module(); w.setup(); });

function material(mesh: MeshData, x: number, y: number): number {
  const solid = w.Manifold.ofMesh(new w.Mesh({ numProp: 3, vertProperties: mesh.positions, triVerts: mesh.indices }));
  const box = w.Manifold.cube([0.5, 0.5, 1]).translate([x - 0.25, y - 0.25, 1]);
  const intersection = solid.intersect(box);
  const volume = intersection.volume();
  for (const m of [solid, box, intersection]) m.delete();
  return volume;
}

describe('continuous rectangle boards', () => {
  const block: SkadisCell[] = [[0, 0], [1, 0], [0, 1], [1, 1]];

  it('keeps 40 mm between slots across every row of the assembled 2×2 board', () => {
    const o = sanitizeSkadis({ ...NEW_SKADIS, tiles: block });
    const plan = planSkadis(o, areas);
    const slots = boardSlots(plan, o);
    for (let y = 20; y < 440; y += 20) {
      const row = slots.filter((s) => s[1] === y).map(([x]) => x).sort((a, b) => a - b);
      const first = y % 40 === 0 ? 40 : 20;
      const expected = [];
      for (let x = first; x < 440; x += 40) expected.push(x);
      expect(row, `slot centers at y=${y} mm`).toEqual(expected);
    }
    // Removing the upper-right tile exposes two edges and the four-way intersection.
    const corner = { ...o, tiles: block.slice(0, 3) };
    const remaining = slotKeys(boardSlots(planSkadis(corner, areas), corner));
    expect(remaining.has('220,60')).toBe(true);
    expect(remaining.has('220,260')).toBe(false);
    expect(remaining.has('220,220')).toBe(false);
  });

  it('cuts the missing slot into both printed edges', () => {
    const o = sanitizeSkadis({ ...NEW_SKADIS, tiles: block.slice(0, 2) });
    const plan = planSkadis(o, areas);
    const specs = skadisTileSpecs(plan, o);
    for (const [i, spec] of specs.entries()) {
      const mesh = buildSkadisTile(w, spec);
      expect(checkPart(w, mesh).issues.filter((issue) => issue.severity === 'error')).toEqual([]);
      const bounds = tileBounds(spec);
      const localX = i === 0 ? 219 : 1;
      const meshX = bounds.w - (localX - bounds.x0);
      expect(material(mesh, meshX, 60)).toBeLessThan(1e-8);
      expect(material(mesh, meshX, 70)).toBeGreaterThan(0.1);
    }
  });

  it('keeps dense slots on both seams and at their crossing', () => {
    const o = sanitizeSkadis({ ...NEW_SKADIS, tiles: block, pattern: 'dense' });
    const plan = planSkadis(o, areas);
    const keys = slotKeys(boardSlots(plan, o));
    for (const center of ['220,60', '60,220', '220,220']) expect(keys.has(center)).toBe(true);
  });

  it('places dense-board joints between slots when filling a space', () => {
    const o = sanitizeSkadis({ ...NEW_SKADIS, layout: 'space', pattern: 'dense', width: 180, height: 420 });
    const narrow = planSkadis(o, areas);
    expect(narrow.joints.some((j) => j.seam === 'y' && j.kind === 'tab')).toBe(true);
    expect(planSkadis({ ...o, join: 'plates' }, areas).warnings.join(' ')).toMatch(/no room for a joint/);
    for (const [width, height] of [[180, 420], [420, 180]]) {
      const plan = planSkadis({ ...o, join: 'plates', pitch: 40, width, height }, areas);
      expect(plan.joints.some((j) => j.kind === 'plate')).toBe(true);
      expect(plan.warnings).toEqual([]);
    }
  });
});

describe('continuous hexagon boards', () => {
  it('restores holes cut by an interior upright seam in the exported tiles and attachment lattice', () => {
    const o = options([[0, 0], [1, 0]]);
    const p = planSkadis(o, areas);
    const [ox, oy] = p.grid!.origin;
    const a = Math.round(p.grid!.q[0] / o.pitch / 2);
    const seam = [ox + p.grid!.q[0] / 2, oy + (a % 2) * o.pitch] as [number, number];
    expect(slotKeys(boardSlots(p, o)).has(seam.join())).toBe(true);
    const specs = skadisTileSpecs(p, o);
    for (const i of [0, 1]) {
      expect(specs[i].slots.some(([x, y]) => Math.abs(p.tiles[i].x0 + x - seam[0]) < 0.002 && Math.abs(p.tiles[i].y0 + y - seam[1]) < 0.002)).toBe(true);
    }
    expect(fitsAt(slotKeys(boardSlots(p, o)), { mounts: [{ di: 0, dj: 0, kind: 'clip' }, { di: 2, dj: 0, kind: 'clip' }] }, { pitch: o.pitch }, ...seam)).toBe(true);
  });

  it('fills the top corner where three neighbours meet, while retaining the exterior border', () => {
    const o = sanitizeSkadis({ ...options(), tileSize: 160 });
    const p = planSkadis(o, areas);
    const [ox, oy] = p.grid!.origin;
    const keys = slotKeys(boardSlots(p, o));
    expect(keys.has(`${ox},${oy + 80}`)).toBe(true);
    const spec = skadisTileSpecs(p, o)[0];
    expect(spec.outline).toContainEqual(p.hex!.poly![0]);
    const mesh = buildSkadisTile(w, spec);
    const b = tileBounds(spec);
    const y = oy + 75 - p.tiles[0].y0 - b.y0;
    const meshX = b.w - (ox - p.tiles[0].x0 - b.x0);
    expect(material(mesh, meshX, y)).toBeLessThan(1e-8);
    expect(material(mesh, meshX - 5, y)).toBeGreaterThan(0.1);
    const one = planSkadis({ ...o, tiles: [[0, 0]] }, areas);
    expect(slotKeys(boardSlots(one, o)).has(`${one.grid!.origin[0]},${one.grid!.origin[1] + 80}`)).toBe(false);
  });

  it('keeps saved boards unchanged unless continuous slots were selected', () => {
    expect(NEW_SKADIS.continuous).toBe(true);
    expect(sanitizeSkadis(DEFAULT_SKADIS).continuous).toBeUndefined();
    const o = sanitizeSkadis({ ...DEFAULT_SKADIS, layout: 'tiles', shape: 'hex', tiles: [[0, 0], [1, 0]] });
    const p = planSkadis(o, areas);
    expect(new Set(skadisTileSpecs(p, o).map((s) => JSON.stringify(s))).size).toBe(1);
  });

  it('uses the same lattice for hexagons filling a space', () => {
    const o = sanitizeSkadis({ ...NEW_SKADIS, layout: undefined, shape: 'hex', continuous: true });
    const p = planSkadis(o, areas);
    expect(p.grid).toBeDefined();
    expect(p.W).toBeLessThanOrEqual(o.width);
    expect(p.H).toBeLessThanOrEqual(o.height);
  });

  it('cuts actual seam openings through closed printable meshes, retaining nearby plastic', () => {
    const o = sanitizeSkadis({ ...options([[0, 0], [1, 0]]), tileSize: 160 });
    const p = planSkadis(o, areas);
    const specs = skadisTileSpecs(p, o);
    for (const [i, s] of specs.entries()) {
      const mesh = buildSkadisTile(w, s);
      expect(checkPart(w, mesh).issues.filter((issue) => issue.severity === 'error')).toEqual([]);
      const b = tileBounds(s);
      const localX = i === 0 ? s.outline.reduce((a, v) => Math.max(a, v[0]), 0) - 1 : 1;
      const meshX = b.w - (localX - b.x0);
      const y = p.grid!.origin[1] - p.tiles[i].y0 - b.y0;
      expect(material(mesh, meshX, y)).toBeLessThan(1e-8);
      expect(material(mesh, meshX, y + 10)).toBeGreaterThan(0.1);
      expect(s.number?.text).toBe(String(i + 1));
    }
  });

  it('keeps square and dense patterns complete throughout an interior hexagon', () => {
    for (const pattern of ['skadis', 'square', 'dense'] as const) {
      const ring: SkadisCell[] = [[0, 0], [-1, 1], [-1, 0], [0, -1], [1, -1], [1, 0], [0, 1]];
      const o = plannedSkadis(sanitizeSkadis({ ...options(ring), pattern, pitch: pattern === 'square' ? 14 : 20 }));
      const p = planSkadis(o, areas);
      const slots = boardSlots(p, o);
      const keys = slotKeys(slots);
      const [ox, oy] = p.grid!.origin;
      const par = pattern === 'square' ? 1 : 0;
      for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
        if (patternSlot(pattern, i + par, j + par)) expect(keys.has(`${Math.round((ox + i * o.pitch) * 100) / 100},${Math.round((oy + j * o.pitch) * 100) / 100}`)).toBe(true);
      }
      const specs = skadisTileSpecs(p, o);
      expect(specs.every((s) => s.mounts.filter((m) => m.screw).length >= 2)).toBe(true);
      const mesh = buildSkadisTile(w, specs[0]);
      expect(checkPart(w, mesh).issues.filter((issue) => issue.severity === 'error')).toEqual([]);
      const bounds = tileBounds(specs[0]);
      for (const mount of specs[0].mounts.filter((m) => m.screw)) {
        expect(material(mesh, bounds.w - (mount.x - bounds.x0), mount.y - bounds.y0)).toBeLessThan(1e-8);
      }
      for (const s of specs) for (const [x, y] of s.slots) {
        const a = (o.slotL - o.slotW) / 2;
        for (const m of s.mounts) expect(Math.hypot(m.x - x, Math.max(0, Math.abs(m.y - y) - a)) - o.slotW / 2).toBeGreaterThanOrEqual(7.99);
        for (const [px, py] of s.pockets) expect(Math.hypot(Math.max(0, Math.abs(px - x) - 10.2), Math.max(0, Math.abs(py - y) - a - 10.2)) - o.slotW / 2).toBeGreaterThanOrEqual(1.19);
      }
      for (const [x, y] of slots) {
        expect(specs.some((s, ti) => s.slots.some(([sx, sy]) => Math.abs(p.tiles[ti].x0 + sx - x) < 0.002 && Math.abs(p.tiles[ti].y0 + sy - y) < 0.002))).toBe(true);
      }
      expect(o.hexGap).toBe(0);
    }
  });

  it('continues every interior row and column through many tiles without accumulating phase changes', () => {
    const many: SkadisCell[] = Array.from({ length: 48 }, (_, k) => {
      const r = Math.floor(k / 8);
      return [k % 8 - Math.floor(r / 2), r];
    });
    const o = plannedSkadis(options(many));
    const p = planSkadis(o, areas);
    const [ox, oy] = p.grid!.origin;
    const a = p.grid!.q[0] / o.pitch / 2;
    const b = p.grid!.r[1] / o.pitch;
    const keys = slotKeys(boardSlots(p, o));
    for (let i = a; i <= 13 * a; i++) for (let j = b; j <= 4 * b; j++) {
      if (patternSlot('skadis', i, j)) expect(keys.has(`${Math.round((ox + i * o.pitch) * 100) / 100},${Math.round((oy + j * o.pitch) * 100) / 100}`)).toBe(true);
    }
  });
});
