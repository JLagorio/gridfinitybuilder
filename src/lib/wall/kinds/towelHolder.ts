/**
 * Dish towel holder, two ways:
 * - 'bar': a towel bar. Two arms out from a back strip carry a round bar the
 *   towel drapes over. The bar's ends drop into open pockets in the arms, a
 *   lip in front of each and a stop on its outside, so a tug down or out on
 *   the towel seats it harder; lift it out to slide a towel on over its end.
 *   The bar is printed with it (lying, cut flat underneath) or a dowel you
 *   cut to length. Like the roll holder it prints upright, the arms fins
 *   standing on the bed, so their layers run the way the towel bends them.
 * - 'grip': push-in grips. Blocks standing out from the back plate, each
 *   split by a zigzag slit that opens into a funnel at the front: push a
 *   corner of the towel in and the slit pinches it. The slit runs top to
 *   bottom, so the towel hangs straight down out of it. Each block is a
 *   prism standing on the bed (its top view extruded up), so it needs no
 *   support and the halves flex in the plane of the layers.
 *
 * Height is the back's: the bar sits at its bottom (taller hangs the bar
 * lower under the clips), and a grip is as tall as the back.
 */
import { backMounts, minHeight } from '../mount';
import { int, num, obj, pick, registerAttachment, type AttachmentPart, type BackPlate, type MountCtx } from '../registry';
import { leverNotes } from './shelf';
import { ROD_FLAT } from './rod';

export interface TowelHolderOptions {
  style: 'bar' | 'grip';
  /** Bar: room between the arms (the folded towel's width), mm. */
  width: number;
  /** Bar: its diameter, mm. */
  rod: number;
  source: 'printed' | 'dowel';
  /** Bar: from the board's front to the bar's axis (room for the towel behind it), mm. */
  reach: number;
  /** Grips side by side. */
  count: number;
  /** Grip: how far out each block stands, mm. */
  depth: number;
  /** Grip: the slit's width, mm (thinner pinches harder; thick towels want more). */
  gap: number;
  /** The back's height, mm. */
  height: number;
}

export const TOWEL_DEFAULTS: TowelHolderOptions = {
  style: 'bar',
  width: 170,
  rod: 14,
  source: 'printed',
  reach: 32,
  count: 1,
  depth: 40,
  gap: 1.2,
  height: 60,
};

/**
 * Back strip, arm thickness, the stop on each pocket's outside, room each side of the towel, wall under the
 * pocket, the lip in front of it (out, and up past the bar's top), clearance round the bar, mm.
 */
export const TOWEL_BAR = { back: 3, arm: 6, stop: 2, side: 2, under: 4, lip: 4, rise: 3, fit: 0.4 } as const;

/**
 * Grips: back plate, each block's width, centre to centre (two lattice steps, so each lines up with a clip column on
 * a standard board), the funnel's mouth and how deep it goes, the slit's zigzag (its swing either side and the length
 * of a zig), the solid left behind the slit's root and the relief hole there, mm.
 */
export const TOWEL_GRIP = { back: 3, block: 30, pitch: 40, mouth: 12, funnel: 10, swing: 2.5, zig: 5, root: 5, relief: 4, edge: 5 } as const;

/** The bar's pocket and where it is (its axis, in the part's frame), the arms' reach and the bar's length. */
export function towelBarGeometry(o: TowelHolderOptions) {
  const B = TOWEL_BAR;
  const w = o.width + 2 * B.side + 2 * B.arm;
  const r = o.rod / 2;
  const pocket = r + B.fit;
  const y = B.under + pocket;
  // At least room for the towel's fold behind it.
  const z = Math.max(o.reach, B.back + pocket + 8);
  const front = y + pocket + B.rise;
  return { w, r, pocket, y, z, front, tip: z + pocket + B.lip, length: w - 2 * B.stop - 1 };
}

/** The grips' run across and where the first block starts. */
export function towelGripGeometry(o: TowelHolderOptions, ctx: MountCtx) {
  const G = TOWEL_GRIP;
  const run = (o.count - 1) * G.pitch + G.block;
  const w = Math.max(run + 2 * G.edge, minWidth(ctx));
  return { w, run, x0: (w - run) / 2, depth: Math.max(o.depth, G.back + G.root + G.relief + G.funnel + 2 * G.zig) };
}

/** Wide enough for a clip and its margins. */
const minWidth = (ctx: MountCtx) => Math.max(30, minHeight(ctx));

/** The back: as tall as asked, room for the clips, and (bar) above the pocket's lip. */
export function towelHeight(o: TowelHolderOptions, ctx: MountCtx): number {
  const h = Math.max(o.height, minHeight(ctx));
  return o.style === 'bar' ? Math.max(h, towelBarGeometry(o).front + 2) : h;
}

registerAttachment<TowelHolderOptions>({
  type: 'towelHolder',
  defaults: TOWEL_DEFAULTS,
  sanitize(raw) {
    const r = obj(raw);
    const d = TOWEL_DEFAULTS;
    return {
      style: pick(r.style, ['bar', 'grip'] as const, d.style),
      width: num(r.width, 40, 400, d.width),
      rod: num(r.rod, 6, 30, d.rod),
      source: pick(r.source, ['printed', 'dowel'] as const, d.source),
      reach: num(r.reach, 15, 120, d.reach),
      count: int(r.count, 1, 8, d.count),
      depth: num(r.depth, 25, 80, d.depth),
      gap: num(r.gap, 0.6, 4, d.gap),
      height: num(r.height, 25, 200, d.height),
    };
  },
  layout(o, ctx) {
    const h = towelHeight(o, ctx);
    if (o.style === 'grip') {
      const g = towelGripGeometry(o, ctx);
      const m = backMounts(g.w, h, ctx, { rows: 3 });
      return { w: g.w, h, depth: g.depth, anchor: m.anchor, mounts: m.mounts, pose: 'upright' };
    }
    const g = towelBarGeometry(o);
    const m = backMounts(g.w, h, ctx, { rows: 3 });
    return { w: g.w, h, depth: g.tip, anchor: m.anchor, mounts: m.mounts, pose: 'upright' };
  },
  backPlate(o, l, ctx): BackPlate | BackPlate[] {
    if (o.style === 'bar') return { x0: TOWEL_BAR.arm + 0.5, x1: l.w - TOWEL_BAR.arm - 0.5, y0: 0, y1: l.h, z: TOWEL_BAR.back };
    // Beside and between the blocks.
    const g = towelGripGeometry(o, ctx);
    const G = TOWEL_GRIP;
    const edges = [0];
    for (let k = 0; k < o.count; k++) edges.push(g.x0 + k * G.pitch - 0.5, g.x0 + k * G.pitch + G.block + 0.5);
    edges.push(l.w);
    const out: BackPlate[] = [];
    for (let k = 0; k < edges.length; k += 2) if (edges[k + 1] - edges[k] > 1) out.push({ x0: edges[k], x1: edges[k + 1], y0: 0, y1: l.h, z: G.back });
    return out;
  },
  summary: (o) =>
    o.style === 'grip'
      ? `${o.count > 1 ? `${o.count} towel grips` : 'Towel grip'} ${Math.round(o.height)} mm tall`
      : `Towel bar ${Math.round(o.width)} mm`,
  notes(o, ctx) {
    const h = towelHeight(o, ctx);
    if (o.style === 'grip') {
      const out = leverNotes(towelGripGeometry(o, ctx).depth, h);
      if (o.gap < 0.8) out.push('A slit under 0.8 mm may print closed: try 1 mm or more.');
      return out;
    }
    const g = towelBarGeometry(o);
    const out = leverNotes(g.tip, h);
    if (o.source === 'printed' && g.length > 250) out.push(`The bar is ${Math.round(g.length)} mm long, more than most printers take: use a dowel.`);
    if (o.width > 250) out.push('A bar that long may sag under a wet towel: a dowel is stiffer.');
    return out;
  },
  parts(o): AttachmentPart[] {
    if (o.style !== 'bar' || o.source !== 'printed') return [];
    const g = towelBarGeometry(o);
    const flat = ROD_FLAT * g.r;
    // The roll holder's rod: lying along x, cut flat underneath; in use, flat side down in its pockets.
    const place = { at: [TOWEL_BAR.stop + 0.5, g.y - flat, g.z - g.r] as [number, number, number], turn: [-90, 0, 0] as [number, number, number] };
    return [{ key: 'bar', name: 'Towel bar', spec: { r: g.r, length: g.length }, w: g.length, d: 2 * g.r, h: g.r + flat, place }];
  },
  hardware: (o) =>
    o.style === 'bar' && o.source === 'dowel' ? [{ item: `Dowel ⌀${o.rod} mm`, count: 1, note: `cut to ${Math.round(towelBarGeometry(o).length)} mm` }] : [],
  // A wet dish towel is about 0.3 kg; a bar might carry two.
  load: (o, l) => (o.style === 'grip' ? { kg: 0.3 * o.count, at: l.depth / 2 } : { kg: 0.6, at: towelBarGeometry(o).z }),
});
