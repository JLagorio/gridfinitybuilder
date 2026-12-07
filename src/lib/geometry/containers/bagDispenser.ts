/** Refillable zip bag box. The lid slides in from the short end and is captured along both long edges. */
import { binKey, binSize, type BinCells, type BinOptions } from '../bin';
import { Scope, assertValid, toMeshData, type Manifold, type MeshData, type Vec2, type Wasm } from '../kernel';
import { stretchOffset } from '../placement';
import { boxAt, extrudePolygon, loftRings, roundedRectRing } from '../shapes';
import { BASE_PROFILE_HEIGHT, BASE_TOP_RADIUS } from '../spec';
import { hasFont, textOutline, textSolid } from '../text';
import { cellRects } from '../variants';
import { containerBase } from './base';
import { registerContainer, type ContainerDef, type ContainerPart } from './registry';

export const BAG_SIZES = ['snack', 'sandwich', 'quart', 'gallon'] as const;
export type BagSize = (typeof BAG_SIZES)[number];
export interface BagDispenserOptions {
  bagSize: BagSize;
  heightMm: number;
  reducedFilament: boolean;
}

export const BAG_HEIGHT_MIN = 28;
export const BAG_HEIGHT_MAX = 210;
export const BAG_DISPENSER_DEFAULTS: BagDispenserOptions = { bagSize: 'sandwich', heightMm: 69.75, reducedFilament: true };

export function bagFootprint(size: BagSize) {
  return { unitsX: size === 'gallon' ? 7 : 5, unitsY: 2 };
}

export function sanitizeBagDispenser(raw: unknown): BagDispenserOptions {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<BagDispenserOptions>;
  const height = typeof r.heightMm === 'number' ? r.heightMm : NaN;
  return {
    bagSize: BAG_SIZES.includes(r.bagSize as BagSize) ? r.bagSize! : BAG_DISPENSER_DEFAULTS.bagSize,
    heightMm: Number.isFinite(height) ? Math.round(Math.min(BAG_HEIGHT_MAX, Math.max(BAG_HEIGHT_MIN, height)) * 100) / 100 : BAG_DISPENSER_DEFAULTS.heightMm,
    reducedFilament: typeof r.reducedFilament === 'boolean' ? r.reducedFilament : BAG_DISPENSER_DEFAULTS.reducedFilament,
  };
}

const WALL = 2;
const FLOOR = BASE_PROFILE_HEIGHT + 1.5;
const LID_HEIGHT = 4;
const LID_SEAT = 4.3;
const LID_EDGE = 1.25;
const LID_END = 1.8;
const JOINT_DEPTH = 4;
const JOINT_PLAY = 0.22;

type Piece = 'whole' | 'first' | 'second';
interface Frame { length: number; breadth: number; rotated: boolean }
interface LidSpec { type: 'lid'; frame: Frame; size: BagSize; piece: Piece }
interface BodySpec { type: 'body'; bin: BinOptions; opts: BagDispenserOptions; cells: BinCells }

function frame(bin: BinOptions, cells: BinCells): Frame {
  const { w, d } = binSize(bin, cells);
  return { length: Math.max(w, d), breadth: Math.min(w, d), rotated: d > w };
}

function lidFrame(f: Frame): Frame {
  return { ...f, length: f.length - 2 * LID_END, breadth: f.breadth - 2 * LID_EDGE };
}

/** Bounds in the assembled body's frame, with a 90° turn when placed lengthwise along Y. */
function bounds(f: Frame, piece: Piece) {
  const lo = piece === 'second' ? 0 : -f.length / 2;
  const hi = piece === 'first' ? JOINT_DEPTH : f.length / 2;
  if (f.rotated) return { x: -f.breadth / 2, y: lo, w: f.breadth, d: hi - lo };
  return { x: lo, y: -f.breadth / 2, w: hi - lo, d: f.breadth };
}

const turn = (s: Scope, solid: Manifold, f: Frame, dir = 1) => f.rotated ? s.t(solid.rotate([0, 0, dir * 90])) : solid;

/** Two vertical dovetails let the halves engage from above. Widen the sockets on every mating face. */
function split(w: Wasm, s: Scope, solid: Manifold, f: Frame, piece: Piece, h: number, lid: boolean) {
  if (piece === 'whole') return solid;
  const grow = piece === 'second' ? JOINT_PLAY : 0;
  const half = s.t(boxAt(w, -f.length, -f.breadth, -1, 0, f.breadth, h + 1));
  const tools = [half];
  const offset = f.breadth / 2 - (lid ? 3.7 : 4.8);
  for (const cy of [-offset, offset]) {
    const neck = (lid ? 0.78 : 1.15) + grow;
    const head = (lid ? 1.75 : 2.45) + grow;
    const pin: Vec2[] = [[-0.5, cy - neck], [0.5 - grow, cy - neck], [JOINT_DEPTH + grow, cy - head],
      [JOINT_DEPTH + grow, cy + head], [0.5 - grow, cy + neck], [-0.5, cy + neck]];
    // Body tongues stop at the tops of their reinforcing pads; the sockets stay open above for assembly.
    tools.push(s.t(extrudePolygon(w, pin, -1, !lid && piece === 'first' ? h - 8 : h + 1)));
  }
  const tool = s.t(w.Manifold.union(tools));
  return s.t(piece === 'first' ? solid.intersect(tool) : solid.subtract(tool));
}

function buildBody(w: Wasm, bin: BinOptions, opts: BagDispenserOptions, cells: BinCells, piece: Piece): MeshData {
  const s = new Scope();
  try {
    const f = frame(bin, cells);
    const hx = f.length / 2;
    const hy = f.breadth / 2;
    const H = opts.heightMm;
    let base = containerBase(w, s, bin, cells, FLOOR);
    if (opts.reducedFilament) {
      const { fx, fy } = stretchOffset(cells.stretch);
      const holes = cellRects(cells).map(c => {
        const dx = c.cw * 0.3;
        const dy = c.cd * 0.3;
        const x = c.cx + fx;
        const y = c.cy + fy;
        return s.t(extrudePolygon(w, roundedRectRing(x - dx, y - dy, x + dx, y + dy, 4), -1, FLOOR + 1));
      });
      base = s.t(base.subtract(s.t(w.Manifold.union(holes))));
    }
    base = turn(s, base, f, -1);
    const outside = s.t(extrudePolygon(w, roundedRectRing(-hx, -hy, hx, hy, BASE_TOP_RADIUS), FLOOR - 0.1, H));
    // The wall thickens at 45° below the tracks, leaving an uninterrupted shelf underneath each edge.
    const inside = (inset: number) => roundedRectRing(-hx + inset, -hy + inset, hx - inset, hy - inset, 1.6);
    const cavity = s.t(loftRings(w, [inside(WALL), inside(WALL), inside(4.5), inside(4.5)], [FLOOR - 0.2, H - 8, H - 5.5, H + 1]));
    let shell = s.t(outside.subtract(cavity));
    if (piece !== 'whole') {
      const pads = [-1, 1].map(sign => {
        const y = sign * (hy - 4.15);
        return s.t(boxAt(w, -5.5, y - 4.15, FLOOR - 0.1, 7, y + 4.15, H - 8));
      });
      shell = s.t(w.Manifold.union([shell, ...pads]));
    }
    const seat = H - LID_SEAT;
    // Open at -X, closed at +X. The upper track follows the lid's 45° edge with sliding clearance.
    const track = (halfWidth: number): Vec2[] => [[-hx - 1, -halfWidth], [hx - LID_END + 0.3, -halfWidth],
      [hx - LID_END + 0.3, halfWidth], [-hx - 1, halfWidth]];
    const side = hy - LID_EDGE + 0.25;
    const channel = s.t(loftRings(w, [track(side), track(side), track(side - 1.65), track(side - 1.65)],
      [seat - 0.25, seat + 2.55, seat + 4.2, H + 1]));
    const body = s.t(base.add(s.t(shell.subtract(channel))));
    let out = turn(s, split(w, s, body, f, piece, H, false), f);
    if (piece === 'second') {
      const b = bounds(f, piece);
      out = s.t(out.translate([-b.x, -b.y, 0]));
    }
    assertValid(out, 'bag dispenser body');
    return toMeshData(out);
  } finally { s.dispose(); }
}

function buildLid(w: Wasm, p: LidSpec): MeshData {
  const s = new Scope();
  try {
    const { frame: f, piece } = p;
    const hx = f.length / 2;
    const hy = f.breadth / 2;
    const ring = (inset: number) => roundedRectRing(-hx, -hy + inset, hx, hy - inset, 2);
    let lid = s.t(loftRings(w, [ring(0), ring(0), ring(1.65)], [0, LID_HEIGHT - 1.65, LID_HEIGHT]));
    // One long straight edge and two sloped shoulders leave finger access and room for the size marking.
    const x = f.length * 0.34;
    const y = Math.min(hy - 6, f.breadth * 0.43);
    const radius = Math.min(5, y / 3);
    const core: Vec2[] = [[-x + radius, -y * 0.18], [-x * 0.32, -y + radius], [x * 0.32, -y + radius],
      [x - radius, -y * 0.18], [x - radius, y - radius], [-x + radius, y - radius]];
    const aperture = s.t(new w.CrossSection([core])).offset(radius, 'Round', 2, 36);
    const cutter = s.t(s.t(s.t(aperture).extrude(6)).translate([0, 0, -1]));
    lid = s.t(lid.subtract(cutter));
    if (hasFont()) {
      // The mark runs across the end panel so long names stay clear of both the pull opening and the rails.
      const endPanel = hx - x;
      const text = textOutline(p.size.toUpperCase(), { size: 8, maxWidth: f.breadth - 12, maxHeight: endPanel - 3 });
      const mark = textSolid(w, text, 0, 0, LID_HEIGHT - 0.6, 1);
      if (mark) {
        const cut = s.t(s.t(s.t(mark).rotate([0, 0, 90])).translate([hx - endPanel / 2, 0, 0]));
        lid = s.t(lid.subtract(cut));
      }
    }
    lid = turn(s, split(w, s, lid, f, piece, LID_HEIGHT, true), f);
    const b = bounds(f, piece);
    const out = s.t(lid.translate([-b.x, -b.y, 0]));
    assertValid(out, 'bag dispenser lid');
    return toMeshData(out);
  } finally { s.dispose(); }
}

const primaryPiece = (o: BagDispenserOptions): Piece => o.bagSize === 'gallon' ? 'first' : 'whole';

function parts(bin: BinOptions, o: BagDispenserOptions, cells: BinCells): ContainerPart[] {
  const f = frame(bin, cells);
  const assembled = bounds(f, 'whole');
  const parts: ContainerPart[] = [];
  const splitBody = primaryPiece(o) === 'first';
  if (splitBody) {
    const b = bounds(f, 'second');
    const spec: BodySpec = { type: 'body', bin, opts: o, cells };
    parts.push({ slot: 'bagBody', index: 1, name: 'Gallon dispenser body, second half', kind: 'bin',
      meshKey: 'bagBody|' + binKey(bin, cells), spec, w: b.w, d: b.d, h: o.heightMm,
      assembled: { x: b.x - assembled.x, y: b.y - assembled.y, z: 0 } });
  }
  const lf = lidFrame(f);
  const pieces: Piece[] = splitBody ? ['first', 'second'] : ['whole'];
  for (const [index, piece] of pieces.entries()) {
    const b = bounds(lf, piece);
    const spec: LidSpec = { type: 'lid', frame: lf, piece, size: o.bagSize };
    const name = o.bagSize[0].toUpperCase() + o.bagSize.slice(1) + ' bag lid';
    parts.push({ slot: 'bagLid', index, name: splitBody ? name + ', ' + piece + ' half' : name, kind: 'lid',
      meshKey: 'bagLid|' + JSON.stringify(spec), spec, w: b.w, d: b.d, h: LID_HEIGHT,
      assembled: { x: b.x - assembled.x, y: b.y - assembled.y, z: o.heightMm - LID_SEAT } });
  }
  return parts;
}

export const BAG_DISPENSER_CONTAINER: ContainerDef<BagDispenserOptions> = {
  kind: 'bagDispenser', label: 'Zip bag dispenser', description: 'Refillable bag storage with a labeled sliding lid.',
  defaults: BAG_DISPENSER_DEFAULTS,
  sanitize: sanitizeBagDispenser,
  key: o => [o.bagSize, o.heightMm, o.reducedFilament ? 'open' : 'solid'].join('|'),
  height: (_bin, o) => o.heightMm,
  bodyPrintSize: (bin, o, cells) => {
    const { w, d } = bounds(frame(bin, cells), primaryPiece(o));
    return { w, d };
  },
  build: (w, bin, o, cells) => buildBody(w, bin, o, cells, primaryPiece(o)),
  parts,
  buildPart: (w, spec) => {
    const p = spec as LidSpec | BodySpec;
    return p.type === 'lid' ? buildLid(w, p) : buildBody(w, p.bin, p.opts, p.cells, 'second');
  },
  summary: (_bin, o) => o.bagSize,
};
registerContainer(BAG_DISPENSER_CONTAINER);
