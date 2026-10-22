/** Complete project files, including meshes/photos, live apart from the fast working autosave. */
export type LibraryFile = Record<string, unknown>;
export interface ProjectVersion { id: string; savedAt: number; recordedAt?: number; file: LibraryFile }
export interface LibraryProject {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  lastOpenedAt?: number;
  revision: number;
  file: LibraryFile;
  versions: ProjectVersion[];
}
export interface ProjectRepository {
  list(): Promise<LibraryProject[]>;
  put(project: LibraryProject, expectedRevision: number | null): Promise<void>;
  remove(id: string): Promise<void>;
}
export class ProjectConflict extends Error {
  constructor() { super('This saved project changed in another tab. Keep a separate copy before continuing.'); }
}
export const MAX_PROJECT_VERSIONS = 8;
export const recentProjects = (a: LibraryProject, b: LibraryProject) => Math.max(b.updatedAt, b.lastOpenedAt ?? 0) - Math.max(a.updatedAt, a.lastOpenedAt ?? 0);

/** Keep the previous durable document before replacing it; frequent autosaves coalesce into minute checkpoints. */
export function reviseProject(p: LibraryProject, file: LibraryFile, now = Date.now(), checkpoint = false): LibraryProject {
  if (JSON.stringify(p.file) === JSON.stringify(file)) return p;
  const latest = p.versions[0];
  const archive = checkpoint || !latest || now - (latest.recordedAt ?? latest.savedAt) >= 60_000;
  return {
    ...p, file, updatedAt: now, revision: p.revision + 1,
    versions: archive
      ? [{ id: `${p.id}-${p.revision}`, savedAt: p.updatedAt, recordedAt: now, file: p.file }, ...p.versions].slice(0, MAX_PROJECT_VERSIONS)
      : p.versions,
  };
}

let opening: Promise<IDBDatabase> | undefined;
function db(): Promise<IDBDatabase> {
  return opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('This browser cannot keep the project library. Download a backup before closing.')); return; }
    const request = indexedDB.open('gridfit-project-library', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('projects', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Close older Gridfit tabs to open the project library.'));
  }).catch((e) => { opening = undefined; throw e; });
}

export const browserProjects: ProjectRepository = {
  async list() {
    const d = await db();
    return new Promise((resolve, reject) => {
      const tx = d.transaction('projects', 'readonly');
      const request = tx.objectStore('projects').getAll();
      tx.oncomplete = () => resolve((request.result as LibraryProject[]).sort(recentProjects));
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('Reading projects was interrupted.'));
    });
  },
  async put(project, expectedRevision) {
    const d = await db();
    return new Promise<void>((resolve, reject) => {
      const tx = d.transaction('projects', 'readwrite');
      const store = tx.objectStore('projects');
      const request = store.get(project.id);
      let conflict = false;
      request.onsuccess = () => {
        const old = request.result as LibraryProject | undefined;
        if ((old?.revision ?? null) !== expectedRevision) { conflict = true; tx.abort(); return; }
        store.put(project);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(conflict ? new ProjectConflict() : tx.error ?? new Error('Saving was interrupted. Your open project is unchanged.'));
    });
  },
  async remove(id) {
    const d = await db();
    return new Promise<void>((resolve, reject) => {
      const tx = d.transaction('projects', 'readwrite');
      tx.objectStore('projects').delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('Deleting was interrupted.'));
    });
  },
};
