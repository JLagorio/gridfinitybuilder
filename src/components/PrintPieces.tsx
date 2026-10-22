import { useState } from 'react';
import { allPrintedOn, failedPart, partId, printableKeys } from '../lib/printed';
import type { PrintJob } from '../lib/project';
import { useStore, useUnits } from '../state/store';
import { selectPrintPieces } from '../state/printPieces';
import { markPieces, resetPieces } from '../state/printed';
import { Section, TextInput } from './fields';
import './printPieces.css';

export type PieceFormat = '3mf' | 'stl' | 'step';

/** Every printable object, including tiles, keys and the small parts of a bin or attachment. */
export function PrintPieces({ job, busy, download }: { job: PrintJob; busy: boolean; download: (key: string, format: PieceFormat) => void }) {
  const record = useStore((s) => s.printed);
  const { fmt } = useUnits();
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(100);
  const keys = printableKeys(job);
  const chosen = new Set(job.picked ?? job.plates.flatMap((p) => p.placements.map((v) => v.key)));
  const done = allPrintedOn(job, record);
  const failed = keys.filter((k) => failedPart(job.parts[k], record));
  const query = search.trim().toLocaleLowerCase();
  const matches = keys.filter((k) => `${job.parts[k].name} ${job.parts[k].kind}`.toLocaleLowerCase().includes(query));
  const pick = (list: string[]) => selectPrintPieces(list.map((k) => partId(job.parts[k])));
  const selected = keys.filter((k) => chosen.has(k));
  return (
    <Section title="Individual pieces" find="print-pieces" set={job.picked !== undefined || failed.length > 0}>
      <p className="muted small">Choose any tiles, bins, lids, dividers or attachments. Only the selected pieces go on the print plates and into their exports.</p>
      <div className="button-row">
        <button className={job.picked === undefined ? 'active' : ''} onClick={() => selectPrintPieces(null)}>Print everything</button>
        <button onClick={() => pick([])}>Choose pieces</button>
        {failed.length > 0 && <button onClick={() => pick(failed)}>Print failed ({failed.length})</button>}
      </div>
      {job.picked !== undefined && <p className="small" role="status">{selected.length} of {keys.length} pieces selected. This includes selected pieces previously printed; “Only what’s changed” applies again when you choose Print everything.</p>}
      <details className="piece-picker" open={job.picked !== undefined || query ? true : undefined}>
        <summary>Choose, download or record individual pieces ({keys.length})</summary>
        <TextInput label="Find a piece" value={search} onChange={(text) => { setSearch(text); setLimit(100); }} placeholder="Piece 2, lid, hook…" />
        <div className="button-row">
          <button disabled={!matches.length} onClick={() => pick([...new Set([...selected, ...matches])])}>Select {query ? 'matches' : 'all'}</button>
          <button disabled={!selected.length} onClick={() => pick(selected.filter((k) => !matches.includes(k)))}>Deselect {query ? 'matches' : 'all'}</button>
        </div>
        <div className="piece-list">
          {matches.slice(0, limit).map((key) => {
            const part = job.parts[key];
            const failure = failedPart(part, record);
            const status = failure ? 'Failed' : done.has(key) || job.leftOut?.includes(key) ? 'Printed' : 'Not printed';
            return <div className={`piece-row${failure ? ' failed' : ''}`} key={key}>
              <label className="piece-choice">
                <input type="checkbox" checked={chosen.has(key)} onChange={(e) => pick(e.target.checked ? [...selected, key] : selected.filter((k) => k !== key))} />
                <span><b>{part.name}</b><small>{fmt(part.w)} × {fmt(part.d)} × {fmt(part.h)} · {status}</small></span>
              </label>
              <div className="button-row">
                <button onClick={() => pick([key])}>Print only this</button>
                {(['3mf', 'stl', 'step'] as const).map((format) => <button key={format} disabled={busy} onClick={() => download(key, format)} aria-label={`Download ${part.name} as ${format.toUpperCase()}`}>.{format}</button>)}
              </div>
              <div className="button-row piece-outcomes">
                <button className="link" disabled={status === 'Printed'} onClick={() => markPieces(job, [key], 'printed')}>Mark printed</button>
                <button className="link" onClick={() => markPieces(job, [key], 'failed')}>Mark failed</button>
                {status !== 'Not printed' && <button className="link" onClick={() => resetPieces(job, [key])}>Reset status</button>}
              </div>
            </div>;
          })}
          {!matches.length && <p className="muted small">{keys.length ? 'No pieces match.' : 'No printable pieces in this scope. Check the drawers and Baseplate / Bins switches.'}</p>}
        </div>
        {matches.length > limit && <button onClick={() => setLimit(limit + 100)}>Show more ({matches.length - limit} remaining)</button>}
        {selected.length > 0 && <div className="button-row">
          <button onClick={() => markPieces(job, selected, 'printed')}>Mark selected printed</button>
          <button onClick={() => markPieces(job, selected, 'failed')}>Mark selected failed</button>
        </div>}
      </details>
      {!!record.history?.length && <details className="print-history">
        <summary>Recent print results ({record.history.length})</summary>
        <ol>{[...record.history].reverse().slice(0, 20).map((attempt, i) => <li key={`${attempt.at}-${i}`}>
          <b>{attempt.outcome === 'printed' ? 'Printed' : 'Failed'} · {attempt.parts.length} piece{attempt.parts.length === 1 ? '' : 's'}</b>
          <small>{new Date(attempt.at).toLocaleString()}</small>
          <span className="small">{attempt.parts.map((p) => p.name).join(', ')}</span>
        </li>)}</ol>
      </details>}
    </Section>
  );
}
