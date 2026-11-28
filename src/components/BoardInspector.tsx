import { baseSpec, type PrintJob } from '../lib/project';
import { sanitizeSkadis, type SkadisOptions } from '../lib/geometry/skadis';
import { partId } from '../lib/printed';
import { useStore, useUnits } from '../state/store';
import { removeTile } from '../state/skadisTiles';
import { selectPrintPieces } from '../state/printPieces';
import { LengthInput, NumberInput, Section, Segmented, Toggle } from './fields';

/** The selected physical tile, with shared dimensions explicitly identified. */
export function BoardInspector({ job, tileId, onClose }: { job: PrintJob; tileId: string; onClose: () => void }) {
  const drawer = useStore((s) => s.drawer);
  const setDrawer = useStore((s) => s.setDrawer);
  const { fmt } = useUnits();
  const d = job.drawers[0];
  const piece = d?.plan.pieces.find((p) => String(p.id) === tileId);
  const part = job.parts[`piece:${tileId}`];
  if (!piece || !part) return null;
  const enc = d.enclosure;
  const grid = enc?.info.skadis?.grid;
  const index = d.plan.pieces.indexOf(piece);
  const cell = grid?.at[index];
  const spec = baseSpec(job.meshes[part.meshKey]);
  const tile = spec?.kind === 'piece' && spec.enclosure?.kind === 'skadis' ? spec.enclosure.tile : null;
  const o = sanitizeSkadis(drawer.skadis);
  const set = (patch: Partial<SkadisOptions>) => setDrawer({ skadis: { ...o, ...patch } });
  const print = () => {
    const s = useStore.getState();
    s.setPrintScope('active');
    useStore.setState({ onlyChanged: false, include: { ...s.include, baseplate: true } });
    selectPrintPieces([partId({ ...part, drawer: s.activeDrawerId })]);
    s.setUI({ tab: 'print', plate: -1 });
  };
  return <>
    <Section title={`Board piece ${tileId}`} aside={<button className="link" onClick={onClose}>Done</button>}>
      <dl className="unit-facts">
        <dt>Size</dt><dd>{fmt(part.w)} × {fmt(part.d)} × {fmt(part.h)}</dd>
        <dt>Position X / Y</dt><dd>{fmt(piece.x0)} / {fmt(piece.y0)}</dd>
        {cell && <><dt>Tile coordinates</dt><dd>{cell[0]}, {cell[1]}</dd></>}
        {tile && <><dt>Insert openings</dt><dd>{tile.slots.length}</dd><dt>Mounting holes</dt><dd>{tile.mounts.filter((m) => m.screw).length}</dd></>}
      </dl>
      <div className="wall-actions">
        <button disabled={!!drawer.haveBaseplate} onClick={print}>Print this piece</button>
        {cell && <button className="danger" disabled={(grid?.at.length ?? 0) <= 1} onClick={() => { removeTile(cell); onClose(); }}>Remove piece</button>}
      </div>
    </Section>
    {drawer.enclosure === 'skadis' && <Section title="Shared board settings">
      <p className="field-hint">These settings apply to every piece, keeping adjacent tiles and attachment mounts compatible.</p>
      <LengthInput label="Board thickness" value={o.thickness} min={3.5} max={10} onChange={(thickness) => set({ thickness })} />
      <Segmented label="Insert pattern" value={o.pattern} options={[{ value: 'skadis', label: 'Skådis' }, { value: 'square', label: 'Square' }, { value: 'dense', label: 'Dense' }]} onChange={(pattern) => set({ pattern })} />
      <NumberInput label="Insert step" value={o.pitch} min={14} max={40} step={0.5} suffix="mm" onChange={(pitch) => set({ pitch })} />
      {o.shape === 'hex' && <Toggle label="Continuous insert grid" checked={!!o.continuous} onChange={(continuous) => set({ continuous })}
        hint="Align inserts across X and Y, including shared seams. Changing this or adding neighbors can require reprinting affected tiles." />}
      <button className="wide" onClick={() => useStore.getState().setUI({ tab: 'drawer' })}>All board settings</button>
    </Section>}
  </>;
}
