/**
 * Towel holder (container kind 'towel'): a Gridfinity bin for dish towels in
 * a drawer, two ways:
 * - 'rolled': towels rolled up lie side by side, each in its own cradle.
 *   Ribs across the bin, a notch in each for every roll, hold them apart and
 *   keep them from rolling, and the towels air underneath.
 * - 'folded': towels folded flat stand on edge in slots between dividers,
 *   like files, so you see each one and pull it out without lifting the rest.
 *   The dividers stop below the walls (`dividerHeight`) so fingers reach in.
 * `direction` turns the rows: 'depth' runs them front to back (towels side
 * by side across the drawer), 'width' runs them across.
 *
 * Height is the bin's own (7 mm units), like any bin; rolls may stand above
 * the walls (notes() says how far, for the drawer).
 *
 * Printing: the ribs and dividers are plain walls standing on the floor; a
 * cradle notch is the lower part of a circle cut from a rib's top, so it
 * never overhangs. Nothing needs support.
 */
import { Scope, assertValid, toMeshData, type Manifold, type MeshData, type Wasm } from '../kernel';
import { BASE_PROFILE_HEIGHT, BASE_TOP_RADIUS, DIVIDER, HEIGHT_UNIT, LIP_DEPTH, LIP_SUPPORT_HEIGHT, WALL } from '../spec';
import { boxAt, extrudePolygon, loftRoundedRect } from '../shapes';
import { binSize, type BinCells, type BinOptions } from '../bin';
import { binFloorZ, lipRise } from '../variants';
import { lipCavityKnots } from '../lip';
import { containerBase, containerRing } from './base';
import { registerContainer, type ContainerDef } from './registry';

export type TowelStyle = 'rolled' | 'folded';
export type TowelDirection = 'depth' | 'width';

export interface TowelOptions {
  style: TowelStyle;
  /** Rolled: a rolled towel's diameter, mm. */
  diameter: number;
  /** Folded: a slot's width (the folded towel's thickness), mm. */
  slot: number;
  /** Folded: the dividers' height, % of the inside height. */
  dividerHeight: number;
  /** Rows front to back ('depth') or across ('width'). */
  direction: TowelDirection;
  /** Stacking lip on top. */
  lip: boolean;
}

export const DEFAULT_TOWEL: TowelOptions = { style: 'rolled', diameter: 50, slot: 25, dividerHeight: 70, direction: 'depth', lip: false };

export const TOWEL = {
  minDiameter: 20,
  maxDiameter: 150,
  minSlot: 8,
  maxSlot: 100,
  minDividerHeight: 20,
  maxDividerHeight: 100,
  /** Rib thickness, room between rolls, how high a roll sits off the floor, how much of its radius the cradle hugs. */
  rib: 2,
  gap: 2,
  lift: 1.5,
  hug: 0.6,
  /** A rib near each end (this far in from the inside wall) and more at most this far apart. */
  ribInset: 6,
  ribSpacing: 60,
  /** Divider thickness. */
  divider: DIVIDER + 0.4,
} as const;

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

const num = (v: unknown, lo: number, hi: number, d: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};
const round1 = (v: number) => Math.round(v * 10) / 10;

export function sanitizeTowel(raw: unknown): TowelOptions {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<TowelOptions>;
  const d = DEFAULT_TOWEL;
  return {
    style: r.style === 'folded' || r.style === 'rolled' ? r.style : d.style,
    diameter: round1(num(r.diameter, TOWEL.minDiameter, TOWEL.maxDiameter, d.diameter)),
    slot: round1(num(r.slot, TOWEL.minSlot, TOWEL.maxSlot, d.slot)),
    dividerHeight: Math.round(num(r.dividerHeight, TOWEL.minDividerHeight, TOWEL.maxDividerHeight, d.dividerHeight)),
    direction: r.direction === 'width' || r.direction === 'depth' ? r.direction : d.direction,
    lip: !!(r.lip ?? d.lip),
  };
}

export function towelKey(o: TowelOptions): string {
  const what = o.style === 'rolled' ? `r${o.diameter}` : `f${o.slot}/${o.dividerHeight}`;
  return `${what}/${o.direction}/${o.lip ? 'L' : 'n'}`;
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

export interface TowelLayout {
  W: number;
  D: number;
  floorTop: number;
  /** Wall height (the lip, if any, sits on top) and overall height. */
  H: number;
  top: number;
  /** Inside, across the rows and along them. */
  across: number;
  along: number;
  /** Rolled: each roll's centre across (from the bin's centre), its axis height, and the ribs' centres along. */
  rolls: number[];
  zRoll: number;
  ribs: number[];
  /** Rib top (rolled) or divider top (folded). */
  zTop: number;
  /** Folded: divider centres across, and each slot's width. */
  dividers: number[];
  slotWidth: number;
  /** How far the rolls stand above the bin's top (0 when they don't). */
  above: number;
}

export function towelLayout(bin: BinOptions, o: TowelOptions, cells?: Partial<BinCells> | null): TowelLayout {
  const { w: W, d: D } = binSize(bin, cells);
  const floorTop = binFloorZ(bin);
  const H = HEIGHT_UNIT * bin.heightUnits;
  const top = H + lipRise({ lip: o.lip });
  const across = (o.direction === 'depth' ? W : D) - 2 * WALL;
  const along = (o.direction === 'depth' ? D : W) - 2 * WALL;
  // Under the lip's support, so a lip prints over nothing.
  const ceiling = o.lip ? H - LIP_SUPPORT_HEIGHT - (LIP_DEPTH - WALL) : H;
  let rolls: number[] = [];
  let ribs: number[] = [];
  let dividers: number[] = [];
  let zRoll = 0;
  let zTop: number;
  let slotWidth = across;
  let above = 0;
  if (o.style === 'rolled') {
    const R = o.diameter / 2;
    const n = Math.max(1, Math.floor((across + TOWEL.gap) / (o.diameter + TOWEL.gap)));
    const pitch = across / n;
    rolls = Array.from({ length: n }, (_, k) => -across / 2 + pitch * (k + 0.5));
    zRoll = floorTop + TOWEL.lift + R;
    zTop = Math.min(ceiling, floorTop + TOWEL.lift + TOWEL.hug * R);
    const span = Math.max(0, along - 2 * TOWEL.ribInset - TOWEL.rib);
    const m = Math.max(2, Math.ceil(span / TOWEL.ribSpacing) + 1);
    ribs = Array.from({ length: m }, (_, k) => -span / 2 + (span * k) / (m - 1));
    above = Math.max(0, zRoll + R - top);
  } else {
    const T = TOWEL.divider;
    const n = Math.max(1, Math.floor((across + T) / (o.slot + T)));
    slotWidth = (across - (n - 1) * T) / n;
    dividers = Array.from({ length: n - 1 }, (_, k) => -across / 2 + (k + 1) * (slotWidth + T) - T / 2);
    zTop = Math.min(ceiling, floorTop + (o.dividerHeight / 100) * (H - floorTop));
  }
  return { W, D, floorTop, H, top, across, along, rolls, zRoll, ribs, zTop, dividers, slotWidth, above };
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

export function buildTowel(w: Wasm, bin: BinOptions, o: TowelOptions, cells: BinCells): MeshData {
  const L = towelLayout(bin, o, cells);
  const { W, D, floorTop, H, top } = L;
  const wallBottom = bin.base === 'flat' ? 0 : BASE_PROFILE_HEIGHT;
  const s = new Scope();
  try {
    const ring = containerRing(bin, cells);
    const outline = (z0: number, z1: number) => s.t(extrudePolygon(w, ring, z0, z1));
    const cavity = s.t(loftRoundedRect(w, 0, 0, W, D, BASE_TOP_RADIUS, lipCavityKnots({ lip: o.lip, lipStyle: 'normal' }, H, wallBottom, floorTop)));
    const parts: Manifold[] = [s.t(outline(wallBottom, top).subtract(cavity)), containerBase(w, s, bin, cells, floorTop)];

    // The inside in the rows' own frame: x across them, y along them (turned to the bin's at the end).
    const inner: Manifold[] = [];
    const a = L.along / 2 + 0.3;
    const z0 = floorTop - 0.3;
    if (o.style === 'rolled') {
      const R = o.diameter / 2;
      const ribs = L.ribs.map((y) => s.t(boxAt(w, -L.across / 2 - 0.3, y - TOWEL.rib / 2, z0, L.across / 2 + 0.3, y + TOWEL.rib / 2, L.zTop)));
      // A notch for every roll: its circle along y, lifted off the floor.
      const notches = L.rolls.map((x) =>
        s.t(s.t(s.t(w.Manifold.cylinder(2 * a + 2, R, R, 96)).rotate([90, 0, 0])).translate([x, a + 1, L.zRoll])),
      );
      inner.push(s.t(s.t(w.Manifold.union(ribs)).subtract(s.t(w.Manifold.union(notches)))));
    } else {
      for (const x of L.dividers) inner.push(s.t(boxAt(w, x - TOWEL.divider / 2, -a, z0, x + TOWEL.divider / 2, a, L.zTop)));
    }
    if (inner.length) {
      let m = s.t(w.Manifold.union(inner));
      if (o.direction === 'width') m = s.t(m.rotate([0, 0, 90]));
      // Kept inside the outline (the rounded corners).
      parts.push(s.t(m.intersect(outline(z0, top))));
    }
    const body = s.t(w.Manifold.union(parts));
    assertValid(body, 'towel holder');
    return toMeshData(body);
  } finally {
    s.dispose();
  }
}

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

export const TOWEL_CONTAINER: ContainerDef<TowelOptions> = {
  kind: 'towel',
  label: 'Towel holder',
  description: 'Dish towels in a drawer: rolled up in cradles side by side, or folded and filed on edge between dividers.',
  defaults: DEFAULT_TOWEL,
  minHeightUnits: 4,
  sanitize: (raw) => sanitizeTowel(raw),
  key: towelKey,
  height: (bin, o) => HEIGHT_UNIT * bin.heightUnits + lipRise({ lip: o.lip }),
  // Rolls standing above the walls count for the drawer's height.
  closedHeight(bin, o) {
    const L = towelLayout(bin, o);
    return L.top + L.above;
  },
  build: (w, bin, o, cells) => buildTowel(w, bin, o, cells),
  summary(bin, o, cells) {
    const L = towelLayout(bin, o, cells);
    if (o.style === 'rolled') return `${L.rolls.length} rolled towel${L.rolls.length > 1 ? 's' : ''}`;
    return `${L.dividers.length + 1} folded towel${L.dividers.length ? 's' : ''}`;
  },
  notes(bin, o, cells) {
    const L = towelLayout(bin, o, cells);
    const out: string[] = [];
    if (o.style === 'rolled') {
      if (o.diameter > L.across) out.push(`a ${round1(o.diameter)} mm roll is wider than the bin: make it wider or turn the rows.`);
      if (L.above > 0.05) out.push(`the rolls stand ${round1(L.above)} mm above the bin's top: leave room in the drawer, or make it taller.`);
    } else {
      if (o.slot > L.across) out.push('the slot is wider than the bin: make it wider or turn the rows.');
      if (o.lip && L.zTop < L.floorTop + (o.dividerHeight / 100) * (L.H - L.floorTop) - 0.05) out.push('the dividers are lowered to stay under the stacking lip.');
    }
    return out;
  },
};

registerContainer(TOWEL_CONTAINER);
