import { useMemo, useState } from 'react';
import { planBagPlacement, type BagSelection } from '../lib/bagPlacement';
import { usableBeds } from '../lib/bedfit';
import {
  BAG_DISPENSER_DEFAULTS, BAG_HEIGHT_MAX, BAG_HEIGHT_MIN, BAG_SIZES, bagFootprint,
} from '../lib/geometry/containers/bagDispenser';
import type { GridLayout } from '../lib/layout/drawer';
import { selectBins } from '../state/selection';
import { useStore, useUnits } from '../state/store';
import { LengthInput, Select, Toggle } from './fields';

export const BAG_CHOICES = BAG_SIZES.map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1) }));

function BagPlacementForm({ layout, onAdded }: { layout: GridLayout; onAdded: () => void }) {
  const bins = useStore((s) => s.bins);
  const setup = useStore((s) => s.setup);
  const addBins = useStore((s) => s.addBins);
  const [choice, setChoice] = useState<BagSelection>('sandwich');
  const [height, setHeight] = useState<number>(BAG_DISPENSER_DEFAULTS.heightMm);
  const [validHeight, setValidHeight] = useState(true);
  const [reduced, setReduced] = useState<boolean>(BAG_DISPENSER_DEFAULTS.reducedFilament);
  const { fmt } = useUnits();
  const plan = useMemo(() => planBagPlacement(layout, bins, choice, height, reduced, usableBeds(setup)),
    [layout, bins, choice, height, reduced, setup]);
  const size = choice !== 'all' && bagFootprint(choice);
  const place = () => {
    const ids = addBins(plan.bins);
    if (!ids.length) return;
    onAdded();
    if (ids.length === 1) selectBins(ids);
  };
  return (
    <div className="group-body">
      <Select<BagSelection> label="Bag size" value={choice} onChange={setChoice}
        options={[...BAG_CHOICES, { value: 'all', label: 'All four sizes' }]}
        hint={size ? `${size.unitsX} × ${size.unitsY} grid units with a labeled sliding lid.` : 'Three 5 × 2 dispensers and one 7 × 2 gallon dispenser.'} />
      <LengthInput label="Overall height" value={height} min={BAG_HEIGHT_MIN} max={BAG_HEIGHT_MAX}
        onChange={setHeight} onValidityChange={setValidHeight} hint={`${fmt(BAG_HEIGHT_MIN)} to ${fmt(BAG_HEIGHT_MAX)}. Each dispenser can be edited after placement.`} />
      <Toggle label="Reduced-filament floor" checked={reduced} onChange={setReduced} />
      {plan.error && <p role="status" className="field-hint">{plan.error}</p>}
      <button type="button" className="primary" disabled={!validHeight || !plan.bins.length} onClick={place}>
        {choice === 'all' ? 'Place all four dispensers' : 'Place dispenser'}
      </button>
    </div>
  );
}

export function AddBagDispensers({ layout }: { layout: GridLayout }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>Add bag dispensers…</button>
      {open && <BagPlacementForm layout={layout} onAdded={() => setOpen(false)} />}
    </>
  );
}
