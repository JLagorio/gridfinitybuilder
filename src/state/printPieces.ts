import { create } from 'zustand';
import { printDrawers, selectedPrintIds, useStore, type Store } from './store';

/** A print selection is a temporary export choice, never a change to the drawer. */
export const usePrintPieces = create<{ context: string; ids: string[] | null }>(() => ({ context: '', ids: null }));
export const pieceContext = (state: Store) => JSON.stringify([
  state.printScope,
  printDrawers(state).map((d) => d.id).sort(),
  state.printScope === 'selected' ? [...selectedPrintIds(state)].sort() : null,
]);
export function selectPrintPieces(ids: string[] | null) {
  usePrintPieces.setState({ context: pieceContext(useStore.getState()), ids: ids === null ? null : [...new Set(ids)] });
  useStore.getState().setUI({ plate: -1 });
}
export const clearPrintPieces = () => usePrintPieces.setState({ context: '', ids: null });

function printSelection(ids: readonly string[], attachments: boolean) {
  const state = useStore.getState();
  const known = new Set((attachments ? state.drawer.attachments ?? [] : state.bins).map((a) => a.id));
  const selected = [...new Set(ids)].filter((id) => known.has(id));
  if (!selected.length) return;
  clearPrintPieces();
  useStore.setState({
    printScope: 'selected',
    onlyChanged: false,
    include: { ...state.include, bins: true },
    ui: {
      ...state.ui,
      ...(attachments ? { selectedAttachment: selected[0], selectedAttachments: selected } : { selectedBinId: selected[0], selectedBinIds: selected }),
      tab: 'print',
      plate: -1,
    },
  });
}

/** Print the selected attachment bodies and every companion part, independently of the board. */
export const printAttachments = (ids: readonly string[]) => printSelection(ids, true);

/** Print selected bins and their lids/inserts, even after bins were excluded or the pieces were printed before. */
export const printBins = (ids: readonly string[]) => printSelection(ids, false);
