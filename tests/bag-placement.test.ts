import { describe, expect, it } from 'vitest';
import { planBagPlacement } from '../src/lib/bagPlacement';
import { mergeBins } from '../src/lib/autofill/apply';
import { bedOvershoot, shrinkToBed } from '../src/lib/bedfit';
import { binCellsAt, DEFAULT_PROJECT, planJob } from '../src/lib/project';
import { binTotalHeight } from '../src/lib/geometry/bin';
import { computeLayout, DEFAULT_DRAWER } from '../src/lib/layout/drawer';
import { useStore } from '../src/state/store';
import { stretchRoom } from '../src/lib/layout/stretch';

const drawer = { ...DEFAULT_DRAWER, mode: 'grid' as const, gridX: 7, gridY: 7 };
const layout = computeLayout(drawer);
const bed = { w: 236, d: 236, h: 256 };

describe('bag dispenser placement', () => {
  it('keeps reference footprints through rotation, size edits, drawer changes and generic drawing', () => {
    const state = () => useStore.getState();
    state().resetAll();
    state().setDrawer(drawer);
    const [bag] = planBagPlacement(layout, [], 'quart', 69.75, false, bed).bins;
    state().setNewBin(bag.opts);
    expect(state().newBin.container).not.toBe('bagDispenser');
    const [id] = state().addBins([bag]);
    state().updateBin(id, { opts: { unitsX: 1, unitsY: 1 } });
    expect(state().bins[0].opts).toMatchObject({ unitsX: 5, unitsY: 2 });
    const obstacle = state().addBin(0, 3, 1, 1);
    state().updateBin(id, { opts: { unitsX: 2, unitsY: 5 } });
    expect(state().bins[0].opts.unitsX).toBe(5);
    state().removeBin(obstacle);
    state().updateBin(id, { opts: { unitsX: 2, unitsY: 5 } });
    expect(state().bins[0].opts.unitsX).toBe(2);
    state().setDrawer({ mode: 'drawer', width: 235.5, depth: 215.5, alignX: 1, fill: 'fit' });
    const changed = computeLayout(state().drawer);
    expect(changed.xs[1] - changed.xs[0]).toBe(25);
    expect(binCellsAt(changed, state().bins[0])).toBeUndefined();
    expect(planJob({ ...DEFAULT_PROJECT, drawer: state().drawer, bins: state().bins }).warnings.some(w => /full.size cells/i.test(w))).toBe(true);
    state().updateBin(id, { x: 1, y: 0 });
    expect(state().bins[0].x).toBe(1);
    state().updateBin(id, { x: 0, y: 0 });
    expect(state().bins[0].x).toBe(1);
    state().resetAll();
  });

  it('skips dispensers of the wrong footprint in batch placement', () => {
    const [bag] = planBagPlacement(layout, [], 'gallon', 68, false, bed).bins;
    const wrong = { ...bag, opts: { ...bag.opts, unitsX: 2, unitsY: 2 } };
    expect(mergeBins(layout, [], [wrong], bed).added).toEqual([]);
    expect(mergeBins(layout, [], [bag], { w: 100, d: 100, h: 180 }).added).toEqual([]);
  });

  it('retains the dispenser above a resized base and offers no stretch over a drawer margin', () => {
    const state = () => useStore.getState();
    state().resetAll();
    state().setDrawer(drawer);
    const [bag] = planBagPlacement(layout, [], 'snack', 50, false, bed).bins;
    const support = state().addBin(0, 0, 5, 2);
    useStore.setState({ bins: [...state().bins, { ...bag, id: 'stacked-bag', on: support }] });
    state().updateBin(support, { opts: { unitsX: 3 } });
    expect(state().bins.map(b => b.opts.unitsX)).toEqual([5, 5]);
    const margins = { left: 10, front: 5, right: 0, back: 0 };
    expect(stretchRoom({ ...layout, margins }, state().bins[1])).toEqual({ left: 0, front: 0, right: 0, back: 0 });
    state().resetAll();
  });
  it('adds the set at its reference footprints and packs the gallon as four printable parts', () => {
    const result = planBagPlacement(layout, [], 'all', 82.5, true, bed);
    expect(result.error).toBeUndefined();
    const { bins } = mergeBins(layout, [], result.bins, bed);
    expect(bins).toHaveLength(4);
    expect(bins.map((b) => [b.x, b.y, b.opts.unitsX, b.opts.unitsY])).toEqual([
      [0, 0, 7, 2], [0, 2, 2, 5], [2, 2, 2, 5], [4, 2, 2, 5],
    ]);
    expect(bins.map((b) => binTotalHeight(b.opts))).toEqual(Array(4).fill(82.5));
    for (const b of bins) expect(bedOvershoot(b.opts, binCellsAt(layout, b), bed)).toBe(0);
    const job = planJob({ ...DEFAULT_PROJECT, drawer, bins });
    const parts = Object.values(job.parts).filter((p) => p.key === 'bin:' + bins[0].id || p.bin === bins[0].id);
    expect(parts).toHaveLength(4);
    expect(parts.filter((p) => p.kind === 'lid')).toHaveLength(2);
    for (const p of parts) {
      expect(Math.max(p.w, p.d)).toBeLessThan(155);
      expect(job.plates.some((plate) => plate.placements.some((v) => v.key === p.key))).toBe(true);
    }
  });

  it('keeps every dispenser out of an undersized or occupied drawer if the full set cannot fit', () => {
    const small = computeLayout({ ...drawer, gridY: 5 });
    expect(planBagPlacement(small, [], 'all', 60, false, bed).bins).toEqual([]);
    const one = planBagPlacement(layout, [], 'gallon', 60, false, bed);
    const occupied = mergeBins(layout, [], one.bins, bed).bins;
    expect(planBagPlacement(layout, occupied, 'all', 60, false, bed).bins).toEqual([]);
  });

  it('can lower an existing dispenser to a shorter printer without changing its footprint or bag size', () => {
    const result = planBagPlacement(layout, [], 'quart', 100, true, bed);
    const original = mergeBins(layout, [], result.bins, bed).bins[0];
    const shorter = shrinkToBed(layout, original, { ...bed, h: 80 });
    expect(binTotalHeight(shorter.opts)).toBe(80);
    expect(shorter.opts).toMatchObject({ unitsX: 5, unitsY: 2, containers: { bagDispenser: { bagSize: 'quart' } } });
  });

  it('rotates onto a half grid and respects blocked cells, narrow edge cells and printer height', () => {
    const half = computeLayout({ ...drawer, gridX: 2, gridY: 5, halfGrid: true });
    const r = planBagPlacement(half, [], 'quart', 75, false, bed);
    expect(r.bins[0]?.opts).toMatchObject({ unitsX: 4, unitsY: 10 });
    expect(planBagPlacement({ ...half, mask: ['1,1'] }, [], 'quart', 75, false, bed).bins).toEqual([]);
    expect(planBagPlacement({ ...half, xs: [0, 15, 36, 57, 78] }, [], 'quart', 75, false, bed).bins).toEqual([]);
    expect(planBagPlacement(half, [], 'quart', 75, false, { ...bed, h: 60 }).error).toBeTruthy();
  });
});
