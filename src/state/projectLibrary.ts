import { create } from 'zustand';
import { browserProjects, recentProjects, reviseProject, type LibraryFile, type LibraryProject, type ProjectRepository } from '../lib/projectLibrary';
import { history, projectFile, useStore } from './store';
import { hadSavedProject, resumeProjectSave, useProjectSave } from './projectStorage';
import { clearPrintPieces } from './printPieces';

const ACTIVE_KEY = 'gridfit-active-project';
const SETUP_KEY = 'gridfit-setup-seen';
const id = () => globalThis.crypto?.randomUUID?.() ?? `project-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const nameOf = (name: string) => name.trim().slice(0, 100) || 'Untitled project';
const meta = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const putMeta = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* The save status explains limited storage. */ } };

export const useProjects = create<{
  entries: LibraryProject[]; activeId: string | null; ready: boolean; busy: boolean; error: string | null; setup: boolean;
}>(() => ({ entries: [], activeId: null, ready: false, busy: false, error: null, setup: false }));
let repository: ProjectRepository = browserProjects;
let started: Promise<void> | undefined;
let suspended = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let serial: Promise<unknown> = Promise.resolve();
let lastDocument = '';
const currentText = () => JSON.stringify(projectFile(useStore.getState()));

function updateEntry(entry: LibraryProject) {
  useProjects.setState((s) => ({ entries: [entry, ...s.entries.filter((p) => p.id !== entry.id)].sort(recentProjects) }));
}
function activate(id: string) {
  useProjects.setState({ activeId: id });
  putMeta(ACTIVE_KEY, id);
}
function report(error: unknown) {
  useProjects.setState({ error: error instanceof Error ? error.message : 'The browser could not save this project. Download a backup before closing.' });
}
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const next = serial.then(async () => {
    useProjects.setState({ busy: true });
    try { return await fn(); } finally { useProjects.setState({ busy: false }); }
  });
  serial = next.catch(() => undefined);
  return next;
}

/** Portable backup, including every available imported mesh and wall photo. Missing assets are reported instead of silently lost. */
export async function completeProjectFile() {
  const [meshes, photos, links] = await Promise.all([import('../lib/imported/meshStore'), import('../lib/wallPlanner/photoStore'), import('../lib/wall/follow')]);
  const file = links.dropLostLinks(projectFile(useStore.getState()));
  const full = await photos.withWallPhoto(await meshes.projectWithMeshes(file));
  const missing = meshes.projectMeshHashes(file).filter((hash) => !full.meshes?.[hash]);
  const photo = file.wall?.photo?.hash;
  if (missing.length || (photo && !full.photos?.[photo])) throw new Error('An imported model or wall photo is missing. Re-import it before saving a complete backup or switching projects.');
  return full;
}

async function loadFile(file: LibraryFile) {
  const [meshes, photos] = await Promise.all([import('../lib/imported/meshStore'), import('../lib/wallPlanner/photoStore')]);
  meshes.adoptMeshes(file.meshes);
  photos.adoptPhotos(file.photos);
  suspended++;
  try { useStore.getState().loadProject(file); history.clear(); clearPrintPieces(); }
  finally { suspended--; }
  lastDocument = currentText();
}

async function putNew(name: string, file: LibraryFile): Promise<LibraryProject> {
  const now = Date.now();
  const entry: LibraryProject = { id: id(), name: nameOf(name), createdAt: now, updatedAt: now, lastOpenedAt: now, revision: 1, file, versions: [] };
  await repository.put(entry, null);
  updateEntry(entry);
  return entry;
}

async function flush(checkpoint = false): Promise<boolean> {
  if (useProjectSave.getState().status === 'conflict') {
    report(new Error('Another tab changed this project. Choose which version to continue with in Projects.'));
    return false;
  }
  try {
    // If an edit arrives while assets are loading, capture it on the next pass before allowing a switch.
    for (;;) {
      const before = currentText();
      const file = await completeProjectFile();
      if (useProjectSave.getState().status === 'conflict') throw new Error('Another tab changed this project. Resolve the conflict in Projects before saving.');
      const s = useProjects.getState();
      const old = s.entries.find((p) => p.id === s.activeId);
      const next = old ? reviseProject(old, file, Date.now(), checkpoint) : await putNew('My project', file);
      if (old && next !== old) { await repository.put(next, old.revision); updateEntry(next); }
      if (!old) activate(next.id);
      lastDocument = before;
      useProjects.setState({ error: null });
      if (currentText() === before) return true;
    }
  } catch (e) { report(e); return false; }
}

export function saveProjectToLibrary(checkpoint = true): Promise<boolean> {
  return exclusive(async () => { await startProjectLibrary(); return flush(checkpoint); });
}

/** Set up the library lazily after the app mounts. Existing browser work becomes its first named project. */
export function startProjectLibrary(): Promise<void> {
  return started ??= (async () => {
    try {
      const entries = await repository.list();
      const active = entries.find((p) => p.id === meta(ACTIVE_KEY));
      useProjects.setState({ entries, activeId: active?.id ?? null });
      // The fast autosave is authoritative for work interrupted before the library's debounce.
      if (!hadSavedProject && active) await loadFile(active.file);
      await flush();
    } catch (e) { report(e); }
    useProjects.setState({ ready: true, setup: !hadSavedProject && !meta(SETUP_KEY) });
    lastDocument = currentText();
  })();
}

export function showProjectSetup() { useProjects.setState({ setup: true }); }
export function dismissProjectSetup() { putMeta(SETUP_KEY, '1'); useProjects.setState({ setup: false }); }

/** New/Open are transactional: the current project is durably saved before replacing the editor. */
export function createLibraryProject(name = 'Untitled project', configure?: () => void): Promise<boolean> {
  return exclusive(async () => {
    await startProjectLibrary();
    if (!(await flush(true))) return false;
    const previous = projectFile(useStore.getState());
    suspended++;
    try {
      useStore.getState().newProject();
      configure?.();
      const file = await completeProjectFile();
      const entry = await putNew(name, file);
      activate(entry.id);
      history.clear();
      clearPrintPieces();
      lastDocument = currentText();
      useProjects.setState({ error: null });
      return true;
    } catch (e) {
      useStore.getState().loadProject(previous);
      report(e);
      return false;
    } finally { suspended--; }
  });
}

export function openLibraryFile(file: unknown, name = 'Imported project'): Promise<boolean> {
  return exclusive(async () => {
    await startProjectLibrary();
    if (!file || typeof file !== 'object' || Array.isArray(file) || ((file as LibraryFile).app && (file as LibraryFile).app !== 'gridfit') ||
      (!Array.isArray((file as LibraryFile).drawers) && !(file as LibraryFile).drawer)) {
      report(new Error('This file is not a Gridfit project.')); return false;
    }
    if (!(await flush(true))) return false;
    try {
      const entry = await putNew(name.replace(/\.gridfit\.json$|\.json$/i, ''), file as LibraryFile);
      await loadFile(entry.file);
      activate(entry.id);
      return true;
    } catch (e) { report(e); return false; }
  });
}

export function switchLibraryProject(id: string): Promise<boolean> {
  return exclusive(async () => {
    if (!(await flush(true))) return false;
    try {
      const entries = await repository.list();
      const entry = entries.find((p) => p.id === id);
      if (!entry) throw new Error('This project was removed in another tab.');
      const opened = { ...entry, lastOpenedAt: Date.now(), revision: entry.revision + 1 };
      await repository.put(opened, entry.revision);
      useProjects.setState({ entries });
      updateEntry(opened);
      await loadFile(entry.file);
      activate(id);
      return true;
    } catch (e) { report(e); return false; }
  });
}

export function renameLibraryProject(id: string, name: string) {
  return exclusive(async () => {
    const old = useProjects.getState().entries.find((p) => p.id === id);
    if (!old) return;
    const next = { ...old, name: nameOf(name), revision: old.revision + 1 };
    try { await repository.put(next, old.revision); updateEntry(next); } catch (e) { report(e); }
  });
}
export function deleteLibraryProject(id: string) {
  return exclusive(async () => {
    if (id === useProjects.getState().activeId) return;
    try { await repository.remove(id); useProjects.setState((s) => ({ entries: s.entries.filter((p) => p.id !== id) })); }
    catch (e) { report(e); }
  });
}

/** Restore creates a new copy, keeping both the current work and its full version history. */
export function restoreProjectVersion(project: LibraryProject, versionId: string): Promise<boolean> {
  const version = project.versions.find((v) => v.id === versionId);
  return version ? openLibraryFile(version.file, `${project.name} · recovered`) : Promise.resolve(false);
}

/** Preserve this tab as a new project before either resolving choice can replace the shared autosave. */
export function resolveProjectConflict(openOther: boolean): Promise<boolean> {
  return exclusive(async () => {
    try {
      const other = useProjectSave.getState().other;
      const file = await completeProjectFile();
      const active = useProjects.getState().entries.find((p) => p.id === useProjects.getState().activeId);
      const saved = await putNew(`${active?.name ?? 'My project'} · this tab`, file);
      if (openOther) {
        if (!other) throw new Error('The other tab cleared its autosave. Your version is preserved as a separate project.');
        const parsed = JSON.parse(other) as { state?: LibraryFile };
        if (!parsed.state) throw new Error('The other save cannot be read. Your current project is preserved. Download a backup before continuing.');
        await loadFile(parsed.state);
        // Resolve after loading so the pending autosave contains the chosen document.
        resumeProjectSave();
        const opened = await putNew(`${active?.name ?? 'Project'} · other tab`, await completeProjectFile());
        activate(opened.id);
      } else { activate(saved.id); resumeProjectSave(); }
      useProjects.setState({ error: null });
      lastDocument = currentText();
      return true;
    } catch (e) { report(e); return false; }
  });
}

useStore.subscribe(() => {
  if (suspended || !useProjects.getState().ready || currentText() === lastDocument) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { void saveProjectToLibrary(false); }, 1200);
});
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('beforeunload', (e) => {
    if (useProjectSave.getState().status !== 'saved' || useProjects.getState().error) { e.preventDefault(); e.returnValue = ''; }
  });
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && useProjects.getState().ready) void saveProjectToLibrary(false);
  });
}

/** Tests use the same workflow with an injected transactional repository. */
export function setProjectRepository(next: ProjectRepository) {
  if (timer) clearTimeout(timer);
  repository = next; started = undefined; serial = Promise.resolve(); lastDocument = ''; suspended = 0;
  useProjects.setState({ entries: [], activeId: null, ready: false, busy: false, error: null, setup: false });
}
