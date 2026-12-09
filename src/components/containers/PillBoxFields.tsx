import { useUnits } from '../../state/store';
import { Segmented, Stepper, Toggle } from '../fields';
import { LabelTextField } from '../LabelFields';
import { PILL, PILL_BOX_CONTAINER, pillLayout, type PillBoxOptions, type PillTextDir, type PillTextStyle } from '../../lib/geometry/containers/pillBox';
import { binCells } from '../../lib/geometry/bin';
import { registerContainerFields, type ContainerFieldsProps } from './registry';

const STYLES: { value: PillTextStyle; label: string; title: string }[] = [
  { value: 'raised', label: 'Raised', title: 'Text stands up from the card: swap filament at its first layer for a two-colour label' },
  { value: 'engraved', label: 'Engraved', title: 'Text cut into the card' },
];
const DIRS: { value: PillTextDir; label: string; title: string }[] = [
  { value: 'across', label: 'Across', title: 'Reads from the front of the drawer' },
  { value: 'along', label: 'Along', title: 'Runs front to back, for long narrow lids' },
];

/** Pill container: compartments, the lid's click and the label card. */
export function PillBoxFields({ bin, value: o, onChange, cells }: ContainerFieldsProps<PillBoxOptions>) {
  const { fmt } = useUnits();
  const c = cells ?? binCells(bin);
  const L = pillLayout(bin, o, c);
  const notes = PILL_BOX_CONTAINER.notes?.(bin, o, c) ?? [];
  const cw = L.cols[0][1] - L.cols[0][0];
  const rd = L.rows[0][1] - L.rows[0][0];
  const n = L.cols.length * L.rows.length;
  return (
    <>
      <div className="row2">
        <Stepper label="Columns" value={o.cols} min={1} max={PILL.maxDiv} onChange={(cols) => onChange({ cols })} />
        <Stepper label="Rows" value={o.rows} min={1} max={PILL.maxDiv} onChange={(rows) => onChange({ rows })} />
      </div>
      <div className="field-hint">
        {n > 1 ? `${n} compartments ${fmt(cw)} × ${fmt(rd)}` : `One compartment ${fmt(cw)} × ${fmt(rd)}`}, {fmt(L.zF - L.floorTop)} deep under the lid. {fmt(L.H)} tall
        with the lid shut.
      </div>
      <Toggle
        label="Rounded floor"
        checked={o.scoops}
        onChange={(scoops) => onChange({ scoops })}
        hint="The floor curves up into the front and back walls, so pills slide out under a fingertip."
      />
      <Toggle
        label="Click shut"
        checked={o.click}
        onChange={(click) => onChange({ click })}
        hint="A small bump on the front sill clicks into the lid, so it stays shut if the box tips over."
      />
      <LabelTextField
        label="Label text"
        value={o.labelText}
        onChange={(labelText) => onChange({ labelText })}
        placeholder="Vitamin D"
        hint={
          L.card
            ? `On a ${fmt(2 * (L.card.half - L.card.thick))} × ${fmt(L.card.length)} card that slides into the lid from the back. Leave it empty for a blank card.`
            : undefined
        }
      />
      {o.labelText.trim() && (
        <>
          <Segmented label="Text" value={o.labelStyle} options={STYLES} onChange={(labelStyle) => onChange({ labelStyle })} />
          <Segmented label="Direction" value={o.textDir} options={DIRS} onChange={(textDir) => onChange({ textDir })} />
        </>
      )}
      <div className="field-hint">
        The lid slides out of the front and the label card slides into the lid from the back, so the box’s back wall holds the card while the lid is shut. To
        relabel, slide the lid out, push the card out and slide a new one in: print just the card from the Print panel. Everything prints without supports.
      </div>
      {notes.map((t) => (
        <div key={t} className="field-error">
          {t[0].toUpperCase() + t.slice(1)}
        </div>
      ))}
    </>
  );
}

registerContainerFields<PillBoxOptions>('pillBox', PillBoxFields);
