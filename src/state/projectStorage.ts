import { create } from 'zustand';
import type { StateStorage } from 'zustand/middleware';

export const PROJECT_KEY = 'gridfit-project';
export type SaveStatus = 'saved' | 'memory' | 'full' | 'conflict';
export const useProjectSave = create<{ status: SaveStatus; savedAt: number | null; other: string | null; unreadable: boolean }>(() => ({
  status: 'saved', savedAt: null, other: null, unreadable: false,
}));

let source: () => StateStorage | null = () => typeof window !== 'undefined' && window.localStorage
  ? window.localStorage : typeof localStorage === 'undefined' ? null : localStorage;
let pending: string | null = null;
let lastWritten: string | null = null;
export let hadSavedProject = false;

function storage() {
  try { return source(); } catch { return null; }
}
function failed(e?: unknown) {
  useProjectSave.setState({ status: /quota/i.test((e as { name?: string })?.name ?? '') ? 'full' : 'memory' });
}

/** Autosave must never interrupt an edit. Failed writes remain in memory and are visible in the top bar. */
export const projectStorage: StateStorage = {
  getItem(key) {
    try {
      const s = storage();
      if (!s) { failed(); return null; }
      const value = s.getItem(key);
      if (typeof value === 'string') {
        hadSavedProject = true;
        // Preserve an unreadable save before allowing a new document to replace it.
        try { JSON.parse(value); } catch {
          try { s.setItem(`${key}-unreadable-${Date.now()}`, value); } catch { /* Keep the original untouched below. */ }
          useProjectSave.setState({ status: 'conflict', other: value, unreadable: true });
          return null;
        }
        lastWritten = value;
      }
      return value;
    } catch (e) { failed(e); return null; }
  },
  setItem(key, value) {
    pending = value;
    if (useProjectSave.getState().status === 'conflict') return;
    try {
      const s = storage();
      if (!s) { failed(); return; }
      s.setItem(key, value);
      lastWritten = value;
      useProjectSave.setState({ status: 'saved', savedAt: Date.now() });
    } catch (e) { failed(e); }
  },
  removeItem(key) {
    try { storage()?.removeItem(key); } catch (e) { failed(e); }
  },
};

/** Other tabs never silently replace the document being edited here. */
export function noticeProjectChange(value: string | null) {
  if (value === lastWritten) return;
  useProjectSave.setState({ status: 'conflict', other: value, unreadable: false });
}
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') window.addEventListener('storage', (e) => {
  if (e.key === PROJECT_KEY || e.key === null) noticeProjectChange(e.newValue);
});

export function resumeProjectSave() {
  useProjectSave.setState({ status: 'memory', other: null, unreadable: false });
  if (pending !== null) projectStorage.setItem(PROJECT_KEY, pending);
}

/** Storage injection for blocked/quota/cross-tab regression tests. */
export function setProjectStorage(s: StateStorage | null) {
  source = () => s;
  pending = lastWritten = null;
  useProjectSave.setState({ status: s ? 'saved' : 'memory', savedAt: null, other: null, unreadable: false });
}
