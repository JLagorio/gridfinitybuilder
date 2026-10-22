/**
 * Integrated square-grid snaps. These are Gridfit's own compliant mounts,
 * derived from the opening profiles used to generate the matching boards.
 * openGrid: published 28 mm grid, 24.8 mm snap, 3.4 mm lite insert (also
 * fits full boards), https://www.opengrid.world/guides/modeling/ and
 * https://github.com/mitufy/opengrid-projects/blob/main/lib/opengrid_base.scad.
 * Multiboard: its adjustable measured throat/face/ring, geometry/multiboard.ts.
 * No claim of a tested load rating is made for these new snap designs.
 *
 * Two lateral spring rails retain the insert inside the opening; relief
 * slots separate them from the solid centre and the attachment's back.
 * The bottom/left lead-in follows the print pose to avoid an unsupported
 * overhang. Nothing projects past the back of either board.
 */
import type { Manifold, Scope, Vec2, Wasm } from '../geometry/kernel';
import { boxAt } from '../geometry/shapes';
import { OPENGRID, octagon } from '../geometry/opengrid';
import type { MountCtx, MountKind, PrintPose } from './registry';

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const FIT = { snug: 0.05, normal: 0.1, loose: 0.2 } as const;

/** Exact envelope and rail profile; depth is positive into the board. */
export function nativeSnap(ctx: MountCtx, barbed = true) {
  const n = ctx.native!;
  const side = FIT[ctx.fit];
  const width = r3(ctx.slotW - 2 * side);
  const openGrid = n.kind === 'opengrid';
  const depth = openGrid ? OPENGRID.snap.lite : Math.max(1.2, ctx.t - 0.3);
  const shoulder = openGrid ? OPENGRID.lipDepth : (ctx.t + n.ring) / 2;
  const space = openGrid ? 0.7 : Math.max(0, (n.face - ctx.slotW) / 2);
  // No retaining shoulder (a custom plain bore) means a friction-fit insert.
  const latch = barbed ? Math.min(0.4, Math.max(0, space - side)) : 0;
  const catchDepth = openGrid ? 2.8 : Math.min(depth - 0.3, shoulder + Math.max(0.2, (ctx.t - shoulder) * 0.65));
  const available = openGrid ? 0.7 : space * Math.max(0, (catchDepth - shoulder) / Math.max(0.001, ctx.t - shoulder));
  const proud = r3(Math.max(0, Math.min(latch, available - side / 2)));
  return {
    width,
    depth,
    shoulder,
    catchDepth,
    proud,
    corner: openGrid ? OPENGRID.snap.corner : width / (2 + Math.SQRT2),
    railLength: openGrid ? 13 : Math.min(12, width * 0.5),
    side,
  };
}

export function nativeMountBox(kind: MountKind, at: Vec2, ctx: MountCtx) {
  const n = nativeSnap(ctx, kind !== 'stud');
  const half = n.width / 2;
  const x = half + (kind === 'hook' ? 0 : n.proud);
  const y = half + (kind === 'hook' ? n.proud : 0);
  return { x0: at[0] - x, x1: at[0] + x, y0: at[1] - y, y1: at[1] + y, z0: -n.depth, z1: 0.5 };
}

/** Opening outline, shared with the front-view editor. */
export function nativeOutline(ctx: MountCtx, x = 0, y = 0, width = ctx.slotW): Vec2[] {
  const cut = ctx.native?.kind === 'opengrid' ? OPENGRID.snap.corner : width / (2 + Math.SQRT2);
  return octagon(x, y, width / 2, width - cut);
}

function extrusion(w: Wasm, s: Scope, p: Vec2[], z0: number, z1: number) {
  return s.t(s.t(w.Manifold.extrude([p], z1 - z0)).translate([0, 0, z0]));
}

export function nativeMountSolid(w: Wasm, s: Scope, at: Vec2, ctx: MountCtx, kind: MountKind, pose: PrintPose, barbed = true): Manifold {
  const n = nativeSnap(ctx, kind !== 'stud' && barbed);
  const half = n.width / 2;
  let m = extrusion(w, s, nativeOutline(ctx, 0, 0, n.width), -n.depth, 0.5);
  const rails: Manifold[] = [];
  if (n.proud > 0) {
    // In (x, depth), extruded along y: tapered lead-in and retaining flank.
    for (const sign of [-1, 1]) {
      let p: Vec2[] = [
        [sign * (half - 0.2), 0],
        [sign * half, 0],
        [sign * half, Math.min(n.shoulder, n.catchDepth - 0.1)],
        [sign * (half + n.proud), n.catchDepth],
        [sign * (half - 0.15), n.depth],
        [sign * (half - 0.2), n.depth],
      ];
      if (sign < 0) p = p.reverse();
      const e = s.t(w.Manifold.extrude([p], Math.min(8, n.railLength - 2)));
      rails.push(s.t(s.t(e.rotate([-90, 0, 0])).translate([0, -Math.min(8, n.railLength - 2) / 2, 0])));
    }
    m = s.t(w.Manifold.union([m, ...rails]));
    const cuts: Manifold[] = [];
    for (const sign of [-1, 1]) {
      const lo = sign > 0 ? half - 2.1 : -half + 1.3;
      cuts.push(s.t(boxAt(w, lo, -n.railLength / 2, -n.depth - 1, lo + 0.8, n.railLength / 2, 1)));
      // The rail must not fuse to the accessory's back at z=0.
      cuts.push(s.t(boxAt(w, sign > 0 ? half - 2.1 : -half - 1, -n.railLength / 2, -0.8, sign > 0 ? half + 1 : -half + 2.1, n.railLength / 2, 1)));
    }
    m = s.t(m.subtract(s.t(w.Manifold.union(cuts))));
  }
  // Side-printed hooks put the spring rails on the upper/lower flats, so a
  // latch never becomes a separate first-layer island underneath the body.
  if (kind === 'hook') m = s.t(m.rotate([0, 0, 90]));
  // Lower the insert's rear bottom by its depth: a 45° printable lead-in.
  const triangle: Vec2[] = [[-half - 1, -n.depth - 1], [-half + n.depth + 1, -n.depth - 1], [-half - 1, 0]];
  const wedge = s.t(w.Manifold.extrude([triangle], n.width + 4));
  // (q, z, e) -> (e, q, z) for upright; (q, z, e) -> (q, e, z) for side.
  const cut = pose === 'upright'
    ? s.t(s.t(wedge.rotate([90, 0, 90])).translate([-half - 2, 0, 0]))
    : s.t(s.t(wedge.rotate([90, 0, 0])).translate([0, half + 2, 0]));
  m = s.t(m.subtract(cut));
  return s.t(m.translate([at[0], at[1], 0]));
}
