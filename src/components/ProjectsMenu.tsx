import { useEffect, useState } from 'react';
import { startProjectLibrary, useProjects } from '../state/projectLibrary';
import { useProjectSave } from '../state/projectStorage';
import { LazyPart, lazyNamed, once } from './lazy';
import './projects.css';

const loadDialogs = once(() => import('./ProjectDialogs'));
const ProjectsDialog = lazyNamed(loadDialogs, 'ProjectsDialog');
const ProjectSetup = lazyNamed(loadDialogs, 'ProjectSetup');

/** Project identity and save health stay visible independently of the current editing tab. */
export function ProjectsMenu() {
  const [open, setOpen] = useState(false);
  const { entries, activeId, error, busy, setup } = useProjects();
  const save = useProjectSave();
  const active = entries.find((p) => p.id === activeId);
  const problem = save.status !== 'saved' || !!error;
  const status = save.status === 'conflict' ? save.unreadable ? 'Saved file needs recovery' : 'Changed in another tab' : save.status === 'full' ? 'Storage full' : save.status === 'memory' ? 'Not saved in this browser' : error ? 'Backup needs attention' : busy ? 'Saving…' : 'Saved locally';
  useEffect(() => { void startProjectLibrary(); }, []);
  return <>
    <button className={`project-current${problem ? ' project-problem' : ''}`} onClick={() => setOpen(true)} title={error ?? 'Open projects, backups and recovery versions'} aria-haspopup="dialog">
      <b>{active?.name ?? 'My project'}</b><small role="status">{status}</small>
    </button>
    {open && <LazyPart scope="Projects"><ProjectsDialog onClose={() => setOpen(false)} /></LazyPart>}
    {setup && !open && <LazyPart scope="Project setup"><ProjectSetup /></LazyPart>}
  </>;
}
