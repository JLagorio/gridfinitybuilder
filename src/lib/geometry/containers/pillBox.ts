/**
 * Pill container (container kind 'pillBox'): a small box for pills, vitamins
 * and medication, with a sliding lid that carries a swappable label card.
 *
 * The box: Gridfinity feet and floor, an outer wall, optional compartments
 * (cols × rows, walls stopping under the lid) and optional rounded floor
 * edges front and back so pills slide out under a fingertip. Its height is
 * the bin's height units, lid included (the lid's top is flush with the rim).
 *
 * The lid slides in from the front (-Y) along a track cut into the left and
 * right walls, and stops against the back wall. Below the track the wall
 * thickens at 45° into a shelf the lid rests on, so the shelf prints without
 * support. Above the lid's 45° edges the walls keep a keeper that stops the
 * lid lifting out. Optional click: a small bump on the front sill clicks over
 * a tooth under the lid; a channel under the lid lets the bump pass while it
 * slides, a pocket holds it when shut.
 *
 * The label: the lid's top has a dovetailed recess (45° undercut sides),
 * closed at the front behind the grip grooves and open at the back. A
 * separately printed card with matching 45° edges slides in from the back.
 * With the lid shut, the box's back wall closes the recess, so the card can't
 * slide out; to relabel, slide the lid out and push the card out the back. The
 * card carries raised or engraved text (or none, to write on), and can be
 * reprinted on its own.
 *
 * Printing: the box prints upright, the lid flat (as it slides), the card flat
 * with its text up. No supports anywhere: the shelf and keeper are 45°, the
 * recess's undercut is 45°.
 */
import { Scope, assertValid, toMeshData, type Manifold, type MeshData, type Vec2, type Vec3, type Wasm } from '../kernel';
import { BASE_TOP_RADIUS, HEIGHT_UNIT } from '../spec';
import { boxAt, extrudePolygon, loftRings, roundedRectRing, ringAt } from '../shapes';
import { binSize, type BinCells, type BinOptions } from '../bin';
import { binFloorZ } from '../variants';
import { fitText, labelLines, sanitizeLabelText } from '../labels';
import { hasFont, textSolid } from '../text';
import { containerBase, containerRing } from './base';
import { registerContainer, type ContainerDef, type ContainerPart } from './registry';
import { cylinderX, prismX } from './box';

export type PillTextStyle = 'raised' | 'engraved';
export type PillTextDir = 'across' | 'along';

export interface PillBoxOptions {
  /** Compartments across the width and along the depth. */
  cols: number;
  rows: number;
  /** Rounded floor edges at the front and back of every compartment. */
  scoops: boolean;
  /** A click detent that holds the lid shut. */
  click: boolean;
  /** Text on the label card ('' = a blank card). */
  labelText: string;
  labelStyle: PillTextStyle;
  /** Text across the lid (read from the front) or along it (read from the side). */
  textDir: PillTextDir;
}

export const DEFAULT_PILL_BOX: PillBoxOptions = {
  cols: 1,
  rows: 1,
  scoops: true,
  click: true,
  labelText: '',
  labelStyle: 'raised',
  textDir: 'across',
};

export const PILL = {
  /** Outer wall below the shelf, and how far in the shelf reaches. */
  wall: 1.6,
  shelf: 4.2,
  divider: 1.2,
  /** Compartment walls stop this far under the lid. */
  dividerGap: 0.4,
  /** Narrowest compartment, mm. */
  minCell: 8,
  maxDiv: 7,
  /** Shortest inside below the shelf's slope; shorter boxes are built taller. */
  minInside: 4,
  minHeightUnits: 3,
  lid: {
    thick: 3.6,
    /** 45° chamfer on the lid's long top edges (the track's ceiling follows it). */
    chamfer: 1.6,
    /** The lid's long edges are this far in from the outline. */
    edge: 1.75,
    /** Sliding clearance at the sides and above the chamfer. */
    side: 0.25,
    ceiling: 0.25,
    /** The lid's top sits this far below the rim. */
    top: 0.3,
    /** Its front edge is this far in from the front of the outline. */
    front: 1,
    /** Back wall the lid stops against, and the play in front of it. */
    endWall: 1.6,
    endPlay: 0.3,
    /** Back corners of the track (about concentric with the outline's) and of the lid. */
    trackCorner: 2.25,
    lidCorner: 2,
    /** Beside the opening the wall is cut away where the outline's front corners would leave it thinner than about 1.2 mm. */
    frontCorner: 2.3,
  },
  /** Grip grooves across the lid in front of the label. */
  grip: { count: 3, first: 2, pitch: 2, depth: 0.5, width: 1.2 },
  label: {
    /** Recess depth (45° undercut over all of it), and lid left beside it at the top. */
    depth: 1.6,
    side: 3.2,
    /** The recess starts this far behind the lid's front edge (the grip). */
    front: 8,
    /** Card clearance at the sides (horizontal) and in thickness. */
    play: 0.25,
    thickPlay: 0.2,
    /** Gap in front of the card. */
    endPlay: 0.15,
    margin: 1.5,
    raise: 0.5,
    engrave: 0.5,
    maxCap: 10,
    /** Smallest recess that still gets a card. */
    minWidth: 8,
    minLength: 10,
  },
  bump: { half: 3, run: 1, height: 0.75, at: 2.4, play: 0.3, depth: 0.95, tooth: 1.5, clear: 0.6 },
} as const;

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

const pick = <T extends string>(v: unknown, allowed: readonly T[], d: T): T => (allowed.includes(v as T) ? (v as T) : d);
const int = (v: unknown, lo: number, hi: number, d: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(Math.min(hi, Math.max(lo, n))) : d;
};

export function sanitizePillBox(raw: unknown): PillBoxOptions {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<PillBoxOptions>;
  const d = DEFAULT_PILL_BOX;
  return {
    cols: int(r.cols, 1, PILL.maxDiv, d.cols),
    rows: int(r.rows, 1, PILL.maxDiv, d.rows),
    scoops: typeof r.scoops === 'boolean' ? r.scoops : d.scoops,
    click: typeof r.click === 'boolean' ? r.click : d.click,
    labelText: sanitizeLabelText(r.labelText),
    labelStyle: pick(r.labelStyle, ['raised', 'engraved'] as const, d.labelStyle),
    textDir: pick(r.textDir, ['across', 'along'] as const, d.textDir),
  };
}

const labelKey = (o: PillBoxOptions) => {
  const t = labelLines(o.labelText);
  return t ? `${o.labelStyle[0]}${o.textDir[0]}${JSON.stringify(t)}` : '-';
};

export function pillBoxKey(o: PillBoxOptions): string {
  return `${o.cols}x${o.rows}/${o.scoops ? 's' : 'n'}/${o.click ? 'c' : 'n'}/${labelKey(o)}`;
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

export interface PillLayout {
  W: number;
  D: number;
  /** Overall height (rim), and what the height units asked for. */
  H: number;
  asked: number;
  floorTop: number;
  /** Track floor: the lid's underside when shut. */
  zF: number;
  /** Where the wall starts thickening into the shelf. */
  shelfStart: number;
  /** Lid half-width and its front and back edges (bin-centered). */
  L: number;
  y0: number;
  y1: number;
  /** Label recess: half-widths at the top and at its floor, front edge; null when the lid is too small. */
  recess: { top: number; bottom: number; y0: number } | null;
  /** The card: half-width at the bottom, thickness, front edge and length. */
  card: { half: number; thick: number; y0: number; length: number } | null;
  /** Compartment column and row spans (x / y), inner faces. */
  cols: [number, number][];
  rows: [number, number][];
}

function spans(lo: number, hi: number, n: number): [number, number][] {
  const t = PILL.divider;
  const each = (hi - lo - (n - 1) * t) / n;
  return Array.from({ length: n }, (_, i) => [lo + i * (each + t), lo + i * (each + t) + each] as [number, number]);
}

/** As many compartments as fit (each at least PILL.minCell). */
function fitSpans(lo: number, hi: number, n: number): [number, number][] {
  for (let k = n; k > 1; k--) {
    const s = spans(lo, hi, k);
    if (s[0][1] - s[0][0] >= PILL.minCell) return s;
  }
  return [[lo, hi]];
}

/** The lid, its label recess and the card, from the outline's size (bin-centered). */
export function pillLidLayout(W: number, D: number) {
  const P = PILL;
  const lid = P.lid;
  const L = W / 2 - lid.edge;
  const y0 = -D / 2 + lid.front;
  const y1 = D / 2 - lid.endWall - lid.endPlay;
  const lb = P.label;
  const top = L - lid.chamfer - lb.side;
  const ry0 = y0 + lb.front;
  const recess = 2 * top >= lb.minWidth && y1 - ry0 >= lb.minLength ? { top, bottom: top + lb.depth, y0: ry0 } : null;
  const thick = lb.depth - lb.thickPlay;
  const card = recess
    ? { half: recess.bottom - lb.play, thick, y0: recess.y0 + lb.endPlay, length: y1 - lb.endPlay - (recess.y0 + lb.endPlay) }
    : null;
  return { L, y0, y1, recess, card };
}

export function pillLayout(bin: BinOptions, o: PillBoxOptions, cells?: BinCells): PillLayout {
  const { w: W, d: D } = binSize(bin, cells);
  const P = PILL;
  const floorTop = binFloorZ(bin);
  const asked = HEIGHT_UNIT * bin.heightUnits;
  const lowest = floorTop + P.minInside + (P.shelf - P.wall) + P.lid.thick + P.lid.top;
  const H = Math.max(asked, lowest);
  const zF = H - P.lid.top - P.lid.thick;
  const inX = W / 2 - P.wall;
  const inY = D / 2 - P.wall;
  return {
    W,
    D,
    H,
    asked,
    floorTop,
    zF,
    shelfStart: zF - (P.shelf - P.wall),
    ...pillLidLayout(W, D),
    cols: fitSpans(-inX, inX, o.cols),
    rows: fitSpans(-inY, inY, o.rows),
  };
}

/** Text on the card laid out in card coordinates (x centered, y from the card's front), or null. */
function cardTextFit(card: NonNullable<PillLayout['card']>, o: PillBoxOptions) {
  const text = labelLines(o.labelText);
  if (!text) return null;
  const m = PILL.label.margin;
  const hx = card.half - card.thick - m;
  const box = { x0: -hx, x1: hx, y0: m, y1: card.length - m };
  if (o.textDir === 'along') {
    // Laid out across, then turned 90° so it runs from the front to the back.
    const along = { x0: box.y0 - card.length / 2, x1: box.y1 - card.length / 2, y0: -hx, y1: hx };
    return fitText(text, along, Math.min(PILL.label.maxCap, 0.6 * 2 * hx));
  }
  return fitText(text, box, Math.min(PILL.label.maxCap, 0.5 * (box.y1 - box.y0)));
}

// ---------------------------------------------------------------------------
// The box
// ---------------------------------------------------------------------------

/** Ring inset from the outline (equal point counts for lofting). */
const inside = (W: number, D: number, inset: number) => roundedRectRing(-W / 2 + inset, -D / 2 + inset, W / 2 - inset, D / 2 - inset, 1.2);
/** The lid's track: open at the front, up to the back wall, rounded at the back. */
const track = (D: number, half: number): Vec2[] =>
  roundedRectRing(-half, -D / 2 - 1, half, D / 2 - PILL.lid.endWall, [0, 0, PILL.lid.trackCorner, PILL.lid.trackCorner]);

/** The detent bump on the front sill (bin-centered). */
function bump(w: Wasm, D: number, zF: number): Manifold {
  const B = PILL.bump;
  const y = -D / 2 + B.at;
  const pts: Vec3[] = [];
  for (const sx of [-1, 1]) {
    pts.push([sx * B.half, y - B.run, zF - 0.01], [sx * B.half, y + B.run, zF - 0.01]);
    pts.push([sx * (B.half - B.height), y - 0.15, zF + B.height], [sx * (B.half - B.height), y + 0.15, zF + B.height]);
  }
  return w.Manifold.hull(pts);
}

export function buildPillBody(w: Wasm, bin: BinOptions, o: PillBoxOptions, cells: BinCells): MeshData {
  const P = PILL;
  const L = pillLayout(bin, o, cells);
  const { W, D, H, zF, floorTop } = L;
  const s = new Scope();
  try {
    const outside = s.t(extrudePolygon(w, containerRing(bin, cells), floorTop - 0.1, H));
    const cavity = s.t(
      loftRings(w, [inside(W, D, P.wall), inside(W, D, P.wall), inside(W, D, P.shelf), inside(W, D, P.shelf)], [floorTop, L.shelfStart, zF, H + 1]),
    );
    const side = L.L + P.lid.side;
    const C = P.lid.chamfer;
    const cut = s.t(
      loftRings(w, [track(D, side), track(D, side), track(D, side - C), track(D, side - C)], [zF, zF + P.lid.thick - C + P.lid.ceiling, zF + P.lid.thick + P.lid.ceiling, H + 1]),
    );
    const fc = P.lid.frontCorner;
    const corners = [-1, 1].map((sx) => s.t(boxAt(w, sx > 0 ? side - 0.01 : -W / 2 - 1, -D / 2 - 1, zF, sx > 0 ? W / 2 + 1 : -side + 0.01, -D / 2 + fc, H + 1)));
    const shell = s.t(s.t(outside.subtract(cavity)).subtract(s.t(w.Manifold.union([cut, ...corners]))));
    const parts: Manifold[] = [containerBase(w, s, bin, cells, floorTop), shell];

    // Compartment walls, stopping under the lid.
    const zTop = zF - P.dividerGap;
    const inX = W / 2 - P.wall + 0.3;
    const inY = D / 2 - P.wall + 0.3;
    const walls: Manifold[] = [];
    for (let i = 1; i < L.cols.length; i++) walls.push(s.t(boxAt(w, L.cols[i - 1][1], -inY, floorTop - 0.1, L.cols[i][0], inY, zTop)));
    for (let i = 1; i < L.rows.length; i++) walls.push(s.t(boxAt(w, -inX, L.rows[i - 1][1], floorTop - 0.1, inX, L.rows[i][0], zTop)));

    // Rounded floor edges at the front and back of each row.
    if (o.scoops) {
      const depth = L.rows[0][1] - L.rows[0][0];
      const r = Math.min(6, depth * 0.3, (zTop - floorTop) * 0.6);
      if (r >= 1) {
        for (const [ya, yb] of L.rows) {
          for (const [y, dir] of [[ya, 1], [yb, -1]] as const) {
            const yc = y + dir * r;
            const block = s.t(boxAt(w, -inX, Math.min(y, yc) - (dir > 0 ? 0.3 : 0), floorTop - 0.1, inX, Math.max(y, yc) + (dir < 0 ? 0.3 : 0), floorTop + r));
            walls.push(s.t(block.subtract(s.t(cylinderX(w, yc, floorTop + r, r, -inX - 1, inX + 1)))));
          }
        }
      }
    }
    if (walls.length) parts.push(s.t(s.t(w.Manifold.union(walls)).intersect(s.t(extrudePolygon(w, containerRing(bin, cells), floorTop - 0.2, zTop)))));
    if (o.click) parts.push(s.t(bump(w, D, zF)));

    const body = s.t(w.Manifold.union(parts));
    assertValid(body, 'pill container');
    return toMeshData(body);
  } finally {
    s.dispose();
  }
}

// ---------------------------------------------------------------------------
// The lid and the card
// ---------------------------------------------------------------------------

export interface PillLidSpec {
  type: 'lid';
  W: number;
  D: number;
  click: boolean;
}

export interface PillCardSpec {
  type: 'card';
  half: number;
  thick: number;
  length: number;
  text: string;
  style: PillTextStyle;
  dir: PillTextDir;
}

/** Build the lid: min corner at the origin, bottom at z = 0, the way it prints and slides. */
export function buildPillLid(w: Wasm, p: PillLidSpec): MeshData {
  const P = PILL;
  const T = P.lid.thick;
  const C = P.lid.chamfer;
  const L = pillLidLayout(p.W, p.D);
  const s = new Scope();
  try {
    const { L: hx, y0, y1 } = L;
    const rf = Math.max(0.5, BASE_TOP_RADIUS - P.lid.front);
    const rb = P.lid.lidCorner;
    const full = roundedRectRing(-hx, y0, hx, y1, [rf, rf, rb, rb]);
    const top = roundedRectRing(-hx + C, y0, hx - C, y1, [Math.max(0.3, rf - C), Math.max(0.3, rf - C), rb, rb]);
    let lid = s.t(w.Manifold.hull([...ringAt(full, 0), ...ringAt(full, T - C), ...ringAt(top, T)]));

    const cuts: Manifold[] = [];
    // Grip grooves across the front.
    const G = P.grip;
    for (let i = 0; i < G.count; i++) {
      const y = y0 + G.first + i * G.pitch;
      cuts.push(
        s.t(
          prismX(
            w,
            [
              [y - G.width / 2 - G.depth, T + G.depth],
              [y + G.width / 2 + G.depth, T + G.depth],
              [y, T - G.depth],
            ],
            -hx + C + 1.5,
            hx - C - 1.5,
          ),
        ),
      );
    }
    // The label recess: 45° undercut sides, closed at the front, open at the back.
    if (L.recess) {
      const r = L.recess;
      const z = T - P.label.depth;
      const pts: Vec3[] = [];
      for (const y of [r.y0, y1 + 1]) {
        pts.push([-r.bottom, y, z], [r.bottom, y, z], [-(r.top - 0.5), y, T + 0.5], [r.top - 0.5, y, T + 0.5]);
      }
      cuts.push(s.t(w.Manifold.hull(pts)));
    }
    // Click: a pocket for the bump at the front, the tooth, a channel to the back.
    if (p.click) {
      const B = P.bump;
      const hw = B.half + B.clear;
      const pocketEnd = -p.D / 2 + B.at + B.run + B.play;
      cuts.push(s.t(boxAt(w, -hw, y0 - 1, -1, hw, pocketEnd, B.depth)));
      cuts.push(s.t(boxAt(w, -hw, pocketEnd + B.tooth, -1, hw, y1 + 1, B.depth)));
    }
    lid = s.t(lid.subtract(s.t(w.Manifold.union(cuts))));
    const out = s.t(lid.translate([hx, -y0, 0]));
    assertValid(out, 'pill container lid');
    return toMeshData(out);
  } finally {
    s.dispose();
  }
}

/** Build the label card: min corner at the origin, flat, text up. */
export function buildPillCard(w: Wasm, p: PillCardSpec): MeshData {
  const s = new Scope();
  try {
    const { half, thick, length } = p;
    const pts: Vec3[] = [];
    for (const y of [0, length]) pts.push([-half, y, 0], [half, y, 0], [-(half - thick), y, thick], [half - thick, y, thick]);
    let card = s.t(w.Manifold.hull(pts));
    const o = { ...DEFAULT_PILL_BOX, labelText: p.text, labelStyle: p.style, textDir: p.dir };
    const fit = cardTextFit({ half, thick, y0: 0, length }, o);
    if (fit) {
      const raised = p.style === 'raised';
      const z0 = raised ? thick - 0.02 : thick - PILL.label.engrave;
      const h = raised ? PILL.label.raise + 0.02 : PILL.label.engrave + 1;
      let m = textSolid(w, fit.outline, fit.cx, fit.cy, z0, h);
      if (m) {
        m = s.t(m);
        if (p.dir === 'along') m = s.t(s.t(m.rotate([0, 0, 90])).translate([0, length / 2, 0]));
        card = s.t(raised ? w.Manifold.union([card, m]) : card.subtract(m));
      }
    }
    const out = s.t(card.translate([half, 0, 0]));
    assertValid(out, 'pill container label');
    return toMeshData(out);
  } finally {
    s.dispose();
  }
}

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

const round1 = (v: number) => Math.round(v * 10) / 10;

export const PILL_BOX_CONTAINER: ContainerDef<PillBoxOptions> = {
  kind: 'pillBox',
  label: 'Pill container',
  description: 'A small box for pills, vitamins and medication with a sliding lid. A printed label card slides into the lid, so you can swap it and reuse the box.',
  defaults: DEFAULT_PILL_BOX,
  minHeightUnits: PILL.minHeightUnits,
  sanitize: (raw) => sanitizePillBox(raw),
  key: pillBoxKey,
  height: (bin, o) => pillLayout(bin, o).H,
  build: (w, bin, o, cells) => buildPillBody(w, bin, o, cells),
  parts(bin, o, cells): ContainerPart[] {
    const L = pillLayout(bin, o, cells);
    const lidSpec: PillLidSpec = { type: 'lid', W: L.W, D: L.D, click: o.click };
    const out: ContainerPart[] = [
      {
        slot: 'pillLid',
        index: 0,
        name: 'Sliding lid',
        kind: 'lid',
        meshKey: `pilllid|${JSON.stringify(lidSpec)}`,
        spec: lidSpec,
        w: 2 * L.L,
        d: L.y1 - L.y0,
        h: PILL.lid.thick,
        assembled: { x: L.W / 2 - L.L, y: L.y0 + L.D / 2, z: L.zF },
      },
    ];
    if (L.card) {
      const text = labelLines(o.labelText);
      const spec: PillCardSpec = { type: 'card', half: L.card.half, thick: L.card.thick, length: L.card.length, text, style: o.labelStyle, dir: o.textDir };
      const raised = !!text && o.labelStyle === 'raised' && !!cardTextFit(L.card, o);
      out.push({
        slot: 'pillLabel',
        index: 0,
        name: text ? `Label card “${text.replace(/\s*\n\s*/g, ' ')}”` : 'Label card (blank)',
        kind: 'label',
        meshKey: `pillcard|${JSON.stringify(spec)}`,
        spec,
        w: 2 * L.card.half,
        d: L.card.length,
        h: L.card.thick + (raised ? PILL.label.raise : 0),
        assembled: { x: L.W / 2 - L.card.half, y: L.card.y0 + L.D / 2, z: L.zF + PILL.lid.thick - PILL.label.depth },
      });
    }
    return out;
  },
  buildPart: (w, spec) => {
    const p = spec as PillLidSpec | PillCardSpec;
    return p.type === 'lid' ? buildPillLid(w, p) : buildPillCard(w, p);
  },
  summary(_bin, o) {
    return o.cols * o.rows > 1 ? `${o.cols}×${o.rows}` : '';
  },
  notes(bin, o, cells) {
    const L = pillLayout(bin, o, cells);
    const out: string[] = [];
    if (L.H > L.asked + 1e-6) out.push(`${bin.heightUnits}u leaves no room inside under the lid, so it is built ${round1(L.H)} mm tall (at least ${Math.ceil(L.H / HEIGHT_UNIT)}u).`);
    if (L.cols.length < o.cols || L.rows.length < o.rows) out.push(`only ${L.cols.length}×${L.rows.length} compartments fit (each needs ${PILL.minCell} mm).`);
    if (!L.card) out.push('the lid is too small for a label card.');
    else if (labelLines(o.labelText) && hasFont() && !cardTextFit(L.card, o)) out.push('the label text doesn’t fit on the card; shorten it.');
    return out;
  },
};

registerContainer(PILL_BOX_CONTAINER);
