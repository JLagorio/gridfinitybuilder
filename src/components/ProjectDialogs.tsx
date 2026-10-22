import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  completeProjectFile, createLibraryProject, deleteLibraryProject, dismissProjectSetup, openLibraryFile,
  renameLibraryProject, resolveProjectConflict, restoreProjectVersion, saveProjectToLibrary,
  showProjectSetup, switchLibraryProject, useProjects,
} from '../state/projectLibrary';
import { useProjectSave } from '../state/projectStorage';
import { useStore } from '../state/store';
import type { LibraryProject } from '../lib/projectLibrary';
import { computeLayout } from '../lib/layout/drawer';
import { DEFAULT_BIN } from '../lib/geometry/bin';
import { LengthInput, NumberInput, Select, TextInput, Toggle } from './fields';
import { Combobox } from './combobox';
import { PRINTER_OPTIONS } from './PrinterFields';
import { downloadBytes } from '../worker/client';
import { DEFAULT_SKADIS } from '../lib/geometry/skadisOptions';

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('button, input')?.focus();
    return () => before?.focus();
  }, []);
  return <div className="overlay projects-overlay" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div ref={ref} className="overlay-card project-dialog" role="dialog" aria-modal="true" aria-label={title} onKeyDown={(e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); onClose(); }
      if (e.key === 'Tab') {
        const items = [...(ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex="0"]') ?? [])].filter((el) => el.getClientRects().length);
        const target = e.shiftKey && document.activeElement === items[0] ? items.at(-1) : !e.shiftKey && document.activeElement === items.at(-1) ? items[0] : undefined;
        if (target) { e.preventDefault(); target.focus(); }
      }
    }}>
      <header><h2>{title}</h2><button className="icon-button" aria-label="Close" onClick={onClose}>×</button></header>
      {children}
    </div>
  </div>;
}

/** A lightweight plan thumbnail: no WebGL capture or imported image payloads. */
function Thumbnail({ project }: { project: LibraryProject }) {
  const docs = project.file.drawers as { drawer?: { enclosure?: string }; bins?: { x: number; y: number; opts?: { unitsX?: number; unitsY?: number } }[] }[] | undefined;
  const first = docs?.[0];
  const bins = first?.bins ?? [];
  const nx = Math.max(4, ...bins.map((b) => b.x + (b.opts?.unitsX ?? 1)));
  const ny = Math.max(3, ...bins.map((b) => b.y + (b.opts?.unitsY ?? 1)));
  return <svg className="project-thumbnail" viewBox={`0 0 ${nx * 10} ${ny * 10}`} aria-hidden="true">
    <rect x="0.5" y="0.5" width={nx * 10 - 1} height={ny * 10 - 1} rx="2" className="project-thumbnail-floor" />
    {first?.drawer?.enclosure && ['skadis', 'opengrid', 'multiboard'].includes(first.drawer.enclosure)
      ? Array.from({ length: 24 }, (_, i) => <rect key={i} x={(i % 6 + 0.5) * nx * 10 / 6} y={(Math.floor(i / 6) + 0.5) * ny * 10 / 4} width="1.3" height="2.5" rx="0.6" />)
      : bins.slice(0, 150).map((b, i) => <rect key={i} x={b.x * 10 + 0.6} y={ny * 10 - (b.y + (b.opts?.unitsY ?? 1)) * 10 + 0.6} width={(b.opts?.unitsX ?? 1) * 10 - 1.2} height={(b.opts?.unitsY ?? 1) * 10 - 1.2} rx="1.3" />)}
  </svg>;
}

export function ProjectsDialog({ onClose }: { onClose: () => void }) {
  const { entries, activeId, busy, error } = useProjects();
  const save = useProjectSave();
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [versions, setVersions] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const backup = async () => {
    try {
      const data = await completeProjectFile();
      const name = entries.find((p) => p.id === activeId)?.name ?? 'My project';
      downloadBytes(new TextEncoder().encode(JSON.stringify(data, null, 2)), `${name.replace(/[^a-z0-9 _-]/gi, '-')}.gridfit.json`, 'application/json');
      setMessage('Backup downloaded, including imported models and the wall photo.');
    } catch (e) { setMessage((e as Error).message); }
  };
  return <Dialog title="Your projects" onClose={() => { if (!busy) onClose(); }}>
    <p className="muted small">Projects and the last eight recovery versions are kept in this browser. Download a backup to keep a copy elsewhere.</p>
    {save.status === 'conflict' && <div className="project-warning" role="alert">
      <p>{save.unreadable ? 'The working autosave could not be read. Its original contents are preserved. Download them before starting a fresh autosave, or recover a project from the library below.' : 'Another tab changed the working autosave. This tab has stopped writing over it. Either choice first saves your work as a separate project.'}</p>
      <div className="button-row"><button disabled={busy} onClick={() => void resolveProjectConflict(false)}>Keep this tab’s version</button>{save.unreadable ? <button onClick={() => downloadBytes(new TextEncoder().encode(save.other ?? ''), 'gridfit-unreadable-autosave.json', 'application/json')}>Download original autosave</button> : <button disabled={busy} onClick={() => void resolveProjectConflict(true)}>Open the other version</button>}</div>
    </div>}
    {(error || save.status === 'full' || save.status === 'memory') && <p className="project-warning" role="alert">{error ?? 'Your latest edits are only in this tab. Download a backup before closing it.'}</p>}
    <div className="button-row project-actions">
      <button disabled={busy} onClick={() => { showProjectSetup(); onClose(); }}>New project…</button>
      <button disabled={busy} onClick={() => file.current?.click()}>Open file…</button>
      <button disabled={busy} onClick={() => void backup()}>Download backup</button>
      <button disabled={busy} onClick={() => void saveProjectToLibrary(true)}>Save checkpoint</button>
    </div>
    <input ref={file} type="file" accept=".json,application/json" hidden onChange={async (e) => {
      const item = e.target.files?.[0]; e.target.value = '';
      if (!item) return;
      try { if (await openLibraryFile(JSON.parse(await item.text()), item.name)) onClose(); }
      catch (err) { setMessage((err as Error).message); }
    }} />
    {message && <p role="status" className="muted small">{message}</p>}
    <TextInput label="Find a project" value={query} onChange={setQuery} />
    <div className="project-cards">
      {entries.filter((p) => p.name.toLocaleLowerCase().includes(query.toLocaleLowerCase())).map((p) => <article className="project-card" key={p.id}>
        <Thumbnail project={p} />
        <div className="project-card-content">
          <b>{p.name}{p.id === activeId ? ' · open' : ''}</b>
          <small className="muted">{new Date(p.updatedAt).toLocaleString()} · {(p.file.drawers as unknown[] | undefined)?.length ?? 1} drawer(s)</small>
          <div className="button-row">
            <button disabled={busy || p.id === activeId} onClick={async () => { if (await switchLibraryProject(p.id)) onClose(); }}>Open</button>
            <button disabled={busy} onClick={() => { const name = prompt('Project name', p.name); if (name?.trim()) void renameLibraryProject(p.id, name); }}>Rename</button>
            <button disabled={busy} onClick={async () => {
              try {
                const copy = p.id === activeId ? await completeProjectFile() : p.file;
                if (await openLibraryFile(copy, `${p.name} · copy`)) onClose();
              } catch (e) { setMessage((e as Error).message); }
            }}>Duplicate</button>
            <button disabled={busy || !p.versions.length} onClick={() => setVersions(versions === p.id ? null : p.id)}>Recovery ({p.versions.length})</button>
            <button className="danger" disabled={busy || p.id === activeId} onClick={() => { if (confirm(`Delete “${p.name}” and its recovery versions from this browser?`)) void deleteLibraryProject(p.id); }}>Delete</button>
          </div>
          {versions === p.id && <div className="project-versions">
            <p className="muted small">Restore opens a new copy, preserving your current work.</p>
            {p.versions.map((v) => <button key={v.id} disabled={busy} onClick={async () => { if (await restoreProjectVersion(p, v.id)) onClose(); }}>Restore {new Date(v.savedAt).toLocaleString()}</button>)}
          </div>}
        </div>
      </article>)}
      {!entries.length && <p className="muted">Your current work will appear here when browser storage is available.</p>}
    </div>
  </Dialog>;
}

export function ProjectSetup() {
  const [step, setStep] = useState(0);
  const [name, setName] = useState('My project');
  const [kind, setKind] = useState<'drawer' | 'bins' | 'skadis'>('drawer');
  const [printer, setPrinter] = useState(useStore.getState().setup.printerId);
  const [bed, setBed] = useState({ w: 256, d: 256, h: 256 });
  const [width, setWidth] = useState(300);
  const [depth, setDepth] = useState(240);
  const [height, setHeight] = useState(60);
  const [gx, setGx] = useState(6);
  const [gy, setGy] = useState(5);
  const [first, setFirst] = useState(true);
  const [done, setDone] = useState(false);
  const { busy, error } = useProjects();
  const create = async () => {
    const ok = await createLibraryProject(name, () => {
      const s = useStore.getState();
      s.setPrinter(printer);
      s.setSetup({ printers: undefined, ...(printer === 'custom' ? { bedW: bed.w, bedD: bed.d, maxH: bed.h } : {}) });
      s.renameDrawer(useStore.getState().activeDrawerId, kind === 'skadis' ? 'Board 1' : 'Drawer 1');
      s.setDrawer(kind === 'skadis' ? { enclosure: 'skadis', skadis: { ...DEFAULT_SKADIS, width, height: depth } }
        : { mode: kind === 'bins' ? 'grid' : 'drawer', width, depth, height, gridX: gx, gridY: gy, haveBaseplate: kind === 'bins' ? true : undefined });
      if (kind !== 'skadis' && first) {
        const layout = computeLayout(useStore.getState().drawer);
        if (layout.nx && layout.ny) {
          s.setNewBin({ ...DEFAULT_BIN, heightUnits: Math.max(1, Math.min(3, Math.floor((height - 10) / 7))) });
          s.addBin(0, 0, Math.min(2, layout.nx), Math.min(2, layout.ny));
        }
      }
      s.setUI({ tab: kind === 'skadis' ? 'drawer' : 'bins' });
    });
    if (ok) setDone(true);
  };
  const testfit = () => {
    dismissProjectSetup();
    useStore.getState().setUI({ tab: 'print' });
    let tries = 0;
    const timer = setInterval(() => {
      const target = document.getElementById('project-testfit');
      if (target) { target.scrollIntoView({ behavior: 'smooth', block: 'start' }); clearInterval(timer); }
      else if (++tries > 30) clearInterval(timer);
    }, 100);
  };
  return <Dialog title={done ? 'Your project is ready' : 'Start a project'} onClose={() => { if (!busy) dismissProjectSetup(); }}>
    {done ? <>
      <p>{kind === 'skadis' ? 'Your board is sized for your wall and printer. Add attachments on the next tab.' : 'Your drawer is ready. Select the first bin to change its size, dividers and label, or draw more bins on the empty grid.'}</p>
      {kind !== 'skadis' && <p className="muted">Print the small test-fit kit first to check the fit before printing the whole drawer.</p>}
      <div className="button-row"><button onClick={dismissProjectSetup}>Start designing</button>{kind !== 'skadis' && <button onClick={testfit}>Print a test-fit kit</button>}</div>
    </> : <>
      <p className="muted small">Step {step + 1} of 3 · You can change these settings later.</p>
      {step === 0 && <>
        <TextInput label="Project name" value={name} onChange={setName} />
        <Select label="What are you making?" value={kind} options={[{ value: 'drawer', label: 'A drawer with a baseplate and bins' }, { value: 'bins', label: 'Bins for a baseplate I already have' }, { value: 'skadis', label: 'A Skådis wall board' }]} onChange={(v) => setKind(v as typeof kind)} />
        <Combobox label="Your printer" value={printer} options={PRINTER_OPTIONS} onChange={setPrinter} />
        {printer === 'custom' && <div className="row3"><LengthInput label="Bed X" value={bed.w} min={80} max={1000} onChange={(w) => setBed({ ...bed, w })} /><LengthInput label="Bed Y" value={bed.d} min={80} max={1000} onChange={(d) => setBed({ ...bed, d })} /><LengthInput label="Max Z" value={bed.h} min={20} max={1000} onChange={(h) => setBed({ ...bed, h })} /></div>}
      </>}
      {step === 1 && <>
        <p>{kind === 'skadis' ? 'Measure the clear space on the wall.' : kind === 'bins' ? 'Count the 42 mm cells in your existing baseplate.' : 'Measure inside the drawer at its narrowest points. Extra measurements can be added later.'}</p>
        {kind === 'bins' ? <div className="row2"><NumberInput label="Cells across" value={gx} min={1} max={100} step={1} suffix="cells" onChange={setGx} /><NumberInput label="Cells deep" value={gy} min={1} max={100} step={1} suffix="cells" onChange={setGy} /></div>
          : <div className="row2"><LengthInput label="Inside width" value={width} min={50} max={3000} onChange={setWidth} /><LengthInput label={kind === 'skadis' ? 'Wall height' : 'Inside depth'} value={depth} min={50} max={3000} onChange={setDepth} /></div>}
        {kind !== 'skadis' && <LengthInput label="Inside height" value={height} min={20} max={1000} onChange={setHeight} hint="From the drawer floor to the underside of whatever is above it." />}
      </>}
      {step === 2 && <>
        <p><b>{name || 'Untitled project'}</b> will start with {kind === 'skadis' ? 'a board split into pieces that fit your printer' : kind === 'bins' ? 'your existing baseplate shown and only new bins to print' : 'a fitted baseplate split into pieces that fit your printer'}.</p>
        {kind !== 'skadis' && <Toggle label="Add a first bin" checked={first} onChange={setFirst} hint="A small 2 × 2 bin, made smaller if your drawer or printer needs it." />}
        <p className="muted small">Your current project stays in the project library.</p>
      </>}
      {error && <p role="alert" className="project-warning">{error}</p>}
      <div className="button-row project-setup-nav"><button onClick={dismissProjectSetup} disabled={busy}>Skip setup</button>{step > 0 && <button disabled={busy} onClick={() => setStep(step - 1)}>Back</button>}{step < 2 ? <button onClick={() => setStep(step + 1)}>Next</button> : <button disabled={busy} onClick={() => void create()}>{busy ? 'Saving…' : 'Create project'}</button>}</div>
    </>}
  </Dialog>;
}
