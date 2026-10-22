import { create } from 'zustand';
import { printDrawers, selectedIds, useStore, type Store } from './store';

/** A print selection is a temporary export choice, never a change to the drawer. */
export const usePrintPieces = create<{ context: string; ids: string[] | null }>(() => ({ context: '', ids: null }));
export const pieceContext = (state: Store) => JSON.stringify([
  state.printScope,
  printDrawers(state).map((d) => d.id).sort(),
  state.printScope === 'selected' ? [...selectedIds(state.ui)].sort() : null,
]);
export function selectPrintPieces(ids: string[] | null) {
  usePrintPieces.setState({ context: pieceContext(useStore.getState()), ids: ids === null ? null : [...new Set(ids)] });
  useStore.getState().setUI({ plate: -1 });
}
export const clearPrintPieces = () => usePrintPieces.setState({ context: '', ids: null });
