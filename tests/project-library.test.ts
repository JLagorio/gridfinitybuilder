import { beforeEach, describe, expect, it } from 'vitest';
import { ProjectConflict, MAX_PROJECT_VERSIONS, reviseProject, type LibraryProject, type ProjectRepository } from '../src/lib/projectLibrary';
import { PROJECT_KEY, noticeProjectChange, projectStorage, resumeProjectSave, setProjectStorage, useProjectSave } from '../src/state/projectStorage';
import {
  completeProjectFile, createLibraryProject, openLibraryFile, resolveProjectConflict, restoreProjectVersion, saveProjectToLibrary,
  setProjectRepository, startProjectLibrary, switchLibraryProject, useProjects,
} from '../src/state/projectLibrary';
import { projectFile, useStore } from '../src/state/store';
import { keepMesh } from '../src/lib/imported/meshStore';
import { keepPhoto } from '../src/lib/wallPlanner/photoStore';
import { externalBin } from '../src/state/externalBins';

class Storage {
  data = new Map<string, string>();
  full = false;
  getItem(key: string) { return this.data.get(key) ?? null; }
  setItem(key: string, value: string) {
    if (this.full) throw new DOMException('Full', 'QuotaExceededError');
    this.data.set(key, value);
  }
  removeItem(key: string) { this.data.delete(key); }
}
class Repository implements ProjectRepository {
  rows = new Map<string, LibraryProject>();
  fail = false;
  async list() { return structuredClone([...this.rows.values()]); }
  async put(p: LibraryProject, expected: number | null) {
    if (this.fail) throw new Error('Storage full');
    if ((this.rows.get(p.id)?.revision ?? null) !== expected) throw new ProjectConflict();
    this.rows.set(p.id, structuredClone(p));
  }
  async remove(id: string) { this.rows.delete(id); }
}
let storage: Storage;
let repo: Repository;
const s = () => useStore.getState();
const active = () => useProjects.getState().entries.find((p) => p.id === useProjects.getState().activeId)!;
beforeEach(() => {
  storage = new Storage(); repo = new Repository();
  setProjectStorage(storage); setProjectRepository(repo);
  s().resetAll();
  useStore.setState({ templates: [], tools: [], wall: undefined });
});

describe('working autosave protection', () => {
  it('keeps editing through full or blocked storage and exposes the failure', () => {
    storage.full = true;
    expect(() => s().setDrawer({ width: 444 })).not.toThrow();
    expect(s().drawer.width).toBe(444);
    expect(useProjectSave.getState().status).toBe('full');
    storage.full = false;
    resumeProjectSave();
    expect(JSON.parse(storage.getItem(PROJECT_KEY)!).state.drawer.width).toBe(444);
    setProjectStorage(null);
    expect(() => s().setDrawer({ width: 445 })).not.toThrow();
    expect(useProjectSave.getState().status).toBe('memory');
  });
  it('does not overwrite a change from another tab until explicitly resolved', () => {
    const initial = storage.getItem(PROJECT_KEY)!;
    noticeProjectChange('{"state":{"other":true}}');
    s().setDrawer({ width: 777 });
    expect(storage.getItem(PROJECT_KEY)).toBe(initial);
    expect(useProjectSave.getState().status).toBe('conflict');
    resumeProjectSave();
    expect(JSON.parse(storage.getItem(PROJECT_KEY)!).state.drawer.width).toBe(777);
  });
  it('preserves unreadable autosaves instead of silently replacing them', () => {
    storage.setItem(PROJECT_KEY, '{broken');
    expect(projectStorage.getItem(PROJECT_KEY)).toBeNull();
    s().setDrawer({ width: 555 });
    expect(storage.getItem(PROJECT_KEY)).toBe('{broken');
    expect(useProjectSave.getState().status).toBe('conflict');
  });
});

describe('named projects and recovery', () => {
  it('saves pending edits before switching, then reopens the full previous document', async () => {
    await startProjectLibrary();
    const first = active().id;
    s().setDrawer({ width: 444 });
    s().addBin(0, 0, 2, 2);
    expect(await createLibraryProject('Workshop', () => s().setDrawer({ width: 222 }))).toBe(true);
    expect(active().name).toBe('Workshop');
    expect(await switchLibraryProject(first)).toBe(true);
    expect(s().drawer.width).toBe(444);
    expect(s().bins).toHaveLength(1);
    expect(repo.rows.size).toBe(2);
  });
  it('refuses to replace current work when its backup cannot be committed', async () => {
    await startProjectLibrary();
    const first = active().id;
    s().setDrawer({ width: 491 });
    repo.fail = true;
    expect(await createLibraryProject('Will not replace')).toBe(false);
    expect(s().drawer.width).toBe(491);
    expect(active().id).toBe(first);
    expect(useProjects.getState().error).toContain('Storage full');
  });
  it('preserves revisions and restores an older design as a new project', async () => {
    await startProjectLibrary();
    s().setDrawer({ width: 444 });
    await saveProjectToLibrary();
    s().setDrawer({ width: 555 });
    await saveProjectToLibrary();
    const old = active();
    const version = old.versions.find((v) => (v.file.drawer as { width: number }).width === 444)!;
    expect(version).toBeDefined();
    expect(await restoreProjectVersion(old, version.id)).toBe(true);
    expect(s().drawer.width).toBe(444);
    expect(active().id).not.toBe(old.id);
    expect((repo.rows.get(old.id)!.file.drawer as { width: number }).width).toBe(555);
  });
  it('will not clobber a library revision saved by another tab', async () => {
    await startProjectLibrary();
    const old = active();
    repo.rows.set(old.id, { ...old, revision: old.revision + 1, name: 'Other tab' });
    s().setDrawer({ width: 484 });
    expect(await saveProjectToLibrary()).toBe(false);
    expect(repo.rows.get(old.id)!.name).toBe('Other tab');
    expect(s().drawer.width).toBe(484);
  });
  it('resolves a tab conflict by preserving this tab before opening the other version', async () => {
    await startProjectLibrary();
    s().setDrawer({ width: 412 });
    const other = { ...projectFile(s()), drawer: { ...s().drawer, width: 618 }, drawers: [{ ...s().drawers[0], drawer: { ...s().drawer, width: 618 } }] };
    noticeProjectChange(JSON.stringify({ state: other, version: 3 }));
    expect(await resolveProjectConflict(true)).toBe(true);
    expect(s().drawer.width).toBe(618);
    expect([...repo.rows.values()].some((p) => (p.file.drawer as { width: number }).width === 412)).toBe(true);
    expect(useProjectSave.getState().status).toBe('saved');
  });
  it('rejects unrelated JSON before replacing current work', async () => {
    await startProjectLibrary();
    const before = projectFile(s());
    expect(await openLibraryFile({ hello: 'world' })).toBe(false);
    expect(projectFile(s())).toEqual(before);
  });
  it('embeds imported mesh and photo bytes so library backups are independent of asset cleanup', async () => {
    const { hash } = keepMesh({ positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), indices: new Uint32Array([0, 1, 2]) });
    const { hash: photo } = keepPhoto(new Uint8Array([255, 216, 255, 217]), 'wall.jpg');
    useStore.setState({
      bins: [externalBin({ name: 'Imported', unitsX: 1, unitsY: 1, mesh: { hash, file: 'part.stl', size: [1, 1, 1], triangles: 1, closed: false } }, 0, 0)],
      wall: { width: 1000, height: 1000, gap: 10, items: [], obstacles: [], photo: { hash: photo, name: 'wall.jpg', w: 100, h: 100, corners: [[0, 0], [100, 0], [100, 100], [0, 100]], ref: 'wall', paper: 'a4', across: false, at: [0, 0], opacity: 1, hidden: false } },
    });
    const file = await completeProjectFile();
    expect(file.meshes?.[hash]).toBeTruthy();
    expect(file.photos?.[photo]).toBeTruthy();
    await startProjectLibrary();
    expect(active().file.meshes).toEqual(file.meshes);
    expect(active().file.photos).toEqual(file.photos);
  });
  it('bounds recovery storage and coalesces automatic edits without losing the current document', () => {
    let p: LibraryProject = { id: 'p', name: 'Test', createdAt: 0, updatedAt: 0, revision: 1, file: { n: 0 }, versions: [] };
    for (let i = 1; i <= 30; i++) p = reviseProject(p, { n: i }, i * 70_000);
    expect(p.versions).toHaveLength(MAX_PROJECT_VERSIONS);
    expect(p.file).toEqual({ n: 30 });
    const next = reviseProject(p, { n: 31 }, 30 * 70_000 + 1000);
    expect(next.versions).toEqual(p.versions);
    expect(next.file).toEqual({ n: 31 });
  });
});
