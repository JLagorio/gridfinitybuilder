import { BAG_HEIGHT_MAX, BAG_HEIGHT_MIN, bagFootprint, type BagDispenserOptions } from '../../lib/geometry/containers/bagDispenser';
import { useUnits } from '../../state/store';
import { BAG_CHOICES } from '../BagDispensers';
import { LengthInput, Select, Toggle } from '../fields';
import { registerContainerFields, type ContainerFieldsProps } from './registry';

function BagDispenserFields({ bin, cells, value, onChange, onBinChange }: ContainerFieldsProps<BagDispenserOptions>) {
  const { fmt } = useUnits();
  const footprint = bagFootprint(value.bagSize);
  return <>
    <Select label="Bag size" value={value.bagSize} options={BAG_CHOICES} onChange={(bagSize) => {
      const next = bagFootprint(bagSize);
      if (next.unitsX === footprint.unitsX) { onChange({ bagSize }); return; }
      const per = cells?.half ? 2 : 1;
      const sideways = bin.unitsY > bin.unitsX;
      onBinChange({
        unitsX: (sideways ? next.unitsY : next.unitsX) * per,
        unitsY: (sideways ? next.unitsX : next.unitsY) * per,
        containers: { ...bin.containers, bagDispenser: { ...value, bagSize } },
      });
    }} hint={`Reference footprint ${footprint.unitsX} × ${footprint.unitsY} grid units.`} />
    <button type="button" onClick={() => onBinChange({ unitsX: bin.unitsY, unitsY: bin.unitsX })}>Rotate 90°</button>
    <LengthInput label="Overall height" value={value.heightMm} min={BAG_HEIGHT_MIN} max={BAG_HEIGHT_MAX}
      onChange={(heightMm) => onChange({ heightMm })} hint={`From the bottom of the feet to the top of the dispenser. Range ${fmt(BAG_HEIGHT_MIN)} to ${fmt(BAG_HEIGHT_MAX)}.`} />
    <Toggle label="Reduced-filament floor" checked={value.reducedFilament} onChange={(reducedFilament) => onChange({ reducedFilament })}
      hint="Leave openings in the floor under the bags." />
    <div className="field-hint">{value.bagSize === 'gallon' ? 'The base and sliding lid each print in two interlocking halves.' : 'The labeled sliding lid prints separately.'}</div>
  </>;
}

registerContainerFields('bagDispenser', BagDispenserFields);
