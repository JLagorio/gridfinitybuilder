import { useUnits } from '../../state/store';
import { LengthInput, Segmented, Slider, Toggle } from '../fields';
import { TOWEL, TOWEL_CONTAINER, towelLayout, type TowelDirection, type TowelOptions, type TowelStyle } from '../../lib/geometry/containers/towel';
import { binCells } from '../../lib/geometry/bin';
import { registerContainerFields, type ContainerFieldsProps } from './registry';

const STYLES: { value: TowelStyle; label: string; title: string }[] = [
  { value: 'rolled', label: 'Rolled', title: 'Rolled-up towels lie side by side, each in its own cradle' },
  { value: 'folded', label: 'Folded', title: 'Folded towels stand on edge between dividers, like files' },
];

const DIRECTIONS: { value: TowelDirection; label: string; title: string }[] = [
  { value: 'depth', label: 'Front to back', title: 'Rows run front to back: towels side by side across the drawer' },
  { value: 'width', label: 'Across', title: 'Rows run across the drawer' },
];

const pct = (v: number) => `${Math.round(v)}%`;

/** Towel holder: rolled or folded, the towel's size, the rows' direction, the lip. */
export function TowelFields({ bin, value: o, onChange, cells }: ContainerFieldsProps<TowelOptions>) {
  const { fmt } = useUnits();
  const c = cells ?? binCells(bin);
  const L = towelLayout(bin, o, c);
  const notes = TOWEL_CONTAINER.notes?.(bin, o, c) ?? [];
  const count = o.style === 'rolled' ? L.rolls.length : L.dividers.length + 1;

  return (
    <>
      <Segmented label="Towels" value={o.style} options={STYLES} onChange={(style) => onChange({ style })} />
      {o.style === 'rolled' ? (
        <LengthInput
          label="Roll diameter"
          value={o.diameter}
          min={TOWEL.minDiameter}
          max={TOWEL.maxDiameter}
          onChange={(diameter) => onChange({ diameter })}
          hint={`A rolled towel, measured across. ${count} fit${count === 1 ? 's' : ''} side by side, each in a cradle.`}
        />
      ) : (
        <>
          <LengthInput
            label="Slot width"
            value={o.slot}
            min={TOWEL.minSlot}
            max={TOWEL.maxSlot}
            onChange={(slot) => onChange({ slot })}
            hint={`A folded towel's thickness. ${count} slot${count === 1 ? '' : 's'}, ${fmt(L.slotWidth)} each.`}
          />
          <Slider
            label="Divider height"
            value={o.dividerHeight}
            min={TOWEL.minDividerHeight}
            max={TOWEL.maxDividerHeight}
            step={5}
            format={pct}
            onChange={(dividerHeight) => onChange({ dividerHeight })}
            hint="Of the inside height: lower dividers leave room for your fingers."
          />
        </>
      )}
      <Segmented label="Rows" value={o.direction} options={DIRECTIONS} onChange={(direction) => onChange({ direction })} />
      <Toggle label="Stacking lip" checked={o.lip} onChange={(lip) => onChange({ lip })} />
      {notes.map((n) => (
        <div key={n} className="field-error">
          {n[0].toUpperCase() + n.slice(1)}
        </div>
      ))}
    </>
  );
}

registerContainerFields<TowelOptions>('towel', TowelFields);
