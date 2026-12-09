import type { Manifold, Scope, Vec2, Wasm } from '../../geometry/kernel';
import { boxAt } from '../../geometry/shapes';
import { prismX, prismY } from '../mount';
import type { AttachmentBuilder } from '../build';
import type { AttachmentLayout, MountCtx } from '../registry';
import { rodBuilder } from './rod.geom';
import { TOWEL_BAR, TOWEL_GRIP, towelBarGeometry, towelGripGeometry, type TowelHolderOptions } from './towelHolder';

const SEGS = 48;

/** A round bar along x from x0, `length` long, its axis at (y, z). */
function bar(w: Wasm, s: Scope, x0: number, length: number, r: number, y: number, z: number): Manifold {
  return s.t(s.t(s.t(w.Manifold.cylinder(length, r, r, SEGS)).rotate([0, 90, 0])).translate([x0, y, z]));
}

/** A circle as a polygon, in the (x, d) plane prismY takes. */
const circle = (x: number, d: number, r: number, n = 24): Vec2[] =>
  Array.from({ length: n }, (_, k) => [x + r * Math.cos((2 * Math.PI * k) / n), d + r * Math.sin((2 * Math.PI * k) / n)] as Vec2);

/** Towel bar: a back strip, two arms with open pockets that the bar drops into, a lip in front of each. */
function barBody(w: Wasm, s: Scope, o: TowelHolderOptions, layout: AttachmentLayout): Manifold {
  const B = TOWEL_BAR;
  const W = layout.w;
  const H = layout.h;
  const g = towelBarGeometry(o);
  // Behind the pocket the arm comes up past the bar's axis, then rises at 45° to the strip.
  const backTop = g.y + 0.5 * g.pocket;
  const behind = g.z - g.pocket;
  const profile: Vec2[] = [
    [0, 0],
    [-g.tip, 0],
    [-g.tip, g.front],
    [-(g.z + g.pocket), g.front],
    [-behind, backTop],
  ];
  if (behind > H - backTop) profile.push([-(behind - (H - backTop)), H], [0, H]);
  else profile.push([0, backTop + behind]);
  const arm = (x0: number) => prismX(w, s, profile, x0, B.arm);
  const body = s.t(w.Manifold.union([s.t(boxAt(w, 0, 0, 0, W, H, B.back)), arm(0), arm(W - B.arm)]));
  // Open pockets from the arms' inner faces, a stop left on the outside.
  const pocket = (x0: number, x1: number) =>
    s.t(w.Manifold.union([bar(w, s, x0, x1 - x0, g.pocket, g.y, g.z), s.t(boxAt(w, x0, g.y, g.z - g.pocket, x1, H + 1, g.z + g.pocket))]));
  return s.t(body.subtract(s.t(w.Manifold.union([pocket(B.stop, B.arm + 1), pocket(W - B.arm - 1, W - B.stop)]))));
}

/** The slit through one grip, centred at x = cx: a funnel at the front, a zigzag in, a relief hole at its root. */
function slit(w: Wasm, s: Scope, o: TowelHolderOptions, cx: number, depth: number, H: number): Manifold {
  const G = TOWEL_GRIP;
  const half = o.gap / 2;
  const zf = depth - G.funnel;
  const zh = G.back + G.root + G.relief / 2;
  const prism = (pts: Vec2[]) => prismY(w, s, pts, -1, H + 2);
  // (x, z) → prismY's (x, d), d = -z.
  const xd = (pts: [number, number][]): Vec2[] => pts.map(([x, z]) => [x, -z] as Vec2);
  const solids: Manifold[] = [
    prism(
      xd([
        [cx - G.mouth / 2, depth + 1],
        [cx - half, zf],
        [cx + half, zf],
        [cx + G.mouth / 2, depth + 1],
      ]),
    ),
    prism(circle(cx, -zh, G.relief / 2)),
  ];
  // The zigzag, from the funnel's end to the relief hole: straight at both ends, swinging side to side between.
  const n = Math.max(2, Math.floor((zf - zh) / G.zig));
  const pts: [number, number][] = Array.from({ length: n + 1 }, (_, k) => [cx + (k === 0 || k === n ? 0 : k % 2 ? G.swing : -G.swing), zf - (k * (zf - zh)) / n]);
  for (let k = 0; k < n; k++) {
    const [x0, z0] = pts[k];
    const [x1, z1] = pts[k + 1];
    const len = Math.hypot(x1 - x0, z1 - z0);
    const nx = (-(z1 - z0) / len) * half;
    const nz = ((x1 - x0) / len) * half;
    solids.push(
      prism(
        xd([
          [x0 + nx, z0 + nz],
          [x1 + nx, z1 + nz],
          [x1 - nx, z1 - nz],
          [x0 - nx, z0 - nz],
        ]),
      ),
    );
    if (k > 0) solids.push(prism(circle(x0, -z0, half, 12)));
  }
  return s.t(w.Manifold.union(solids));
}

/** Push-in grips: blocks out from a back plate, each split top to bottom by a slit that pinches a towel. */
function gripBody(w: Wasm, s: Scope, o: TowelHolderOptions, layout: AttachmentLayout, ctx: MountCtx): Manifold {
  const G = TOWEL_GRIP;
  const W = layout.w;
  const H = layout.h;
  const g = towelGripGeometry(o, ctx);
  const c = 2; // The blocks' front corners, chamfered.
  const parts: Manifold[] = [s.t(boxAt(w, 0, 0, 0, W, H, G.back))];
  const cuts: Manifold[] = [];
  for (let k = 0; k < o.count; k++) {
    const x0 = g.x0 + k * G.pitch;
    const x1 = x0 + G.block;
    parts.push(
      prismY(
        w,
        s,
        [
          [x0, -(G.back - 0.5)],
          [x1, -(G.back - 0.5)],
          [x1, -(g.depth - c)],
          [x1 - c, -g.depth],
          [x0 + c, -g.depth],
          [x0, -(g.depth - c)],
        ],
        0,
        H,
      ),
    );
    cuts.push(slit(w, s, o, (x0 + x1) / 2, g.depth, H));
  }
  return s.t(s.t(w.Manifold.union(parts)).subtract(s.t(w.Manifold.union(cuts))));
}

export const towelHolderBuilder: AttachmentBuilder<TowelHolderOptions> = {
  body(w, s, o, layout, ctx) {
    return o.style === 'grip' ? gripBody(w, s, o, layout, ctx) : barBody(w, s, o, layout);
  },
  // The bar: the roll holder's rod, lying along x and cut flat underneath.
  part: (w, spec: { r: number; length: number }, ctx) => rodBuilder.part!(w, spec as never, ctx),
};
