import { bagFootprintFits } from './bagFit';
import type { NewBin } from './autofill/apply';
import { bedProblem, type Beds } from './bedfit';
import { canPlace, rectsOverlap, withBlocked, type CellRect } from './bins';
import { DEFAULT_BIN, type BinOptions } from './geometry/bin';
import { bagFootprint, type BagSize } from './geometry/containers/bagDispenser';
import { GRID } from './geometry/spec';
import { cellsPerUnit, type GridLayout } from './layout/drawer';
import type { PlacedBin } from './project';

export type BagSelection = BagSize | 'all';
interface Candidate extends CellRect { opts: BinOptions }

/** Place the dispensers at their reference sizes. Try both orientations and add a set only if all four fit. */
export function planBagPlacement(
  layout: GridLayout, bins: PlacedBin[], choice: BagSelection, heightMm: number, reducedFilament: boolean, bed: Beds,
): { bins: NewBin[]; error?: string } {
  const sizes: BagSize[] = choice === 'all' ? ['gallon', 'snack', 'sandwich', 'quart'] : [choice];
  const per = cellsPerUnit(layout);
  const pitch = GRID / per;
  const occupied = withBlocked(bins, layout.mask);
  const candidates: Candidate[][] = [];
  for (const bagSize of sizes) {
    const { unitsX, unitsY } = bagFootprint(bagSize);
    const long = unitsX * per, short = unitsY * per;
    const horizontalFirst = choice !== 'all' || bagSize === 'gallon';
    const widths = horizontalFirst ? [long, short] : [short, long];
    const spots: Candidate[] = [];
    let printable = false;
    let bedError = '';
    for (const w of widths) {
      const d = w === long ? short : long;
      const opts: BinOptions = {
        ...DEFAULT_BIN, unitsX: w, unitsY: d, container: 'bagDispenser',
        containers: { bagDispenser: { bagSize, heightMm, reducedFilament } },
      };
      const cells = { x: Array(w).fill(pitch), y: Array(d).fill(pitch), half: !!layout.halfGrid };
      const problem = bedProblem(opts, cells, bed);
      if (problem) { bedError = problem; continue; }
      printable = true;
      for (let y = 0; y + d <= layout.ny; y++) {
        for (let x = 0; x + w <= layout.nx; x++) {
          const rect = { x, y, w, d };
          if (bagFootprintFits(layout, opts, x, y) && canPlace(occupied, rect, layout.nx, layout.ny)) spots.push({ ...rect, opts });
        }
      }
    }
    if (!printable) return { bins: [], error: bedError };
    candidates.push(spots);
  }

  const placed: Candidate[] = [];
  function fit(index: number, start: number): boolean {
    if (index === sizes.length) return true;
    for (let i = start; i < candidates[index].length; i++) {
      const spot = candidates[index][i];
      if (placed.some((other) => rectsOverlap(spot, other))) continue;
      placed.push(spot);
      // The three smaller bags share a footprint and their candidate lists have the same order.
      if (fit(index + 1, choice === 'all' && index > 0 ? i + 1 : 0)) return true;
      placed.pop();
    }
    return false;
  }
  if (!fit(0, 0)) {
    const need = choice === 'all' ? 'The set needs three 5 × 2 spaces and one 7 × 2 space. It fits an empty 7 × 7 grid.'
      : `This dispenser needs a free ${choice === 'gallon' ? '7' : '5'} × 2 space in either orientation.`;
    return { bins: [], error: need };
  }
  return { bins: placed.map(({ x, y, opts }) => ({ x, y, opts })) };
}
