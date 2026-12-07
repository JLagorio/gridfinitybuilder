import type { BinOptions } from './geometry/bin';
import { bagFootprint, sanitizeBagDispenser } from './geometry/containers/bagDispenser';
import { GRID } from './geometry/spec';
import { cellsPerUnit, type GridLayout } from './layout/drawer';

/** Reference-size footprint in this drawer's cells, retaining the dispenser's orientation. */
export function bagGridFootprint(opts: BinOptions, half: boolean) {
  const base = bagFootprint(sanitizeBagDispenser(opts.containers?.bagDispenser).bagSize);
  const per = half ? 2 : 1;
  return opts.unitsY > opts.unitsX
    ? { unitsX: base.unitsY * per, unitsY: base.unitsX * per }
    : { unitsX: base.unitsX * per, unitsY: base.unitsY * per };
}

/** Dispensers keep their fitted feet when moved. Each occupied cell must have the reference pitch. */
export function bagFootprintFits(layout: GridLayout, opts: BinOptions, x: number, y: number) {
  if (opts.container !== 'bagDispenser') return true;
  const size = bagGridFootprint(opts, !!layout.halfGrid);
  if (opts.unitsX !== size.unitsX || opts.unitsY !== size.unitsY) return false;
  const pitch = GRID / cellsPerUnit(layout);
  const full = (bounds: number[], start: number, count: number) => {
    if (!Number.isInteger(start) || start < 0 || start + count >= bounds.length) return false;
    for (let i = start; i < start + count; i++) {
      if (Math.abs(bounds[i + 1] - bounds[i] - pitch) > 0.01) return false;
    }
    return true;
  };
  return full(layout.xs, x, size.unitsX) && full(layout.ys, y, size.unitsY);
}
