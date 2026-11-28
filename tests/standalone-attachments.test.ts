import { beforeEach, describe, expect, it } from 'vitest';
import { allDrawers, printDrawers, selectedPrintIds, useStore } from '../src/state/store';
import { clearPrintPieces, pieceContext, printAttachments, printBins, selectPrintPieces, usePrintPieces } from '../src/state/printPieces';
import { planPrint } from '../src/lib/project';
import { coveredParts, NO_PRINTS, recordParts } from '../src/lib/printed';
import { DEFAULT_BIN } from '../src/lib/geometry/bin';
import '../src/lib/gridBoardPlan';

const state = () => useStore.getState();
const kinds = ['skadis', 'opengrid', 'multiboard'] as const;
const placements = (job: ReturnType<typeof planPrint>) => job.plates.flatMap((p) => p.placements.map((v) => job.parts[v.key]));
function board(kind: typeof kinds[number]) {
  state().setDrawer({ enclosure: kind, attachments: [
    { id: 'bin-a', type: 'bin', x: 60, y: 100, opts: {} },
    { id: 'bin-b', type: 'bin', x: 180, y: 100, opts: {} },
    { id: 'fit', type: 'fitTest', x: 60, y: 160, opts: {} },
    { id: 'hook', type: 'hook', x: 140, y: 160, opts: {} },
    { id: 'box', type: 'lidBox', x: 180, y: 200, opts: {} },
  ] });
}
function job() {
  const s = state(), docs = printDrawers(s), full = allDrawers(s);
  const pick = usePrintPieces.getState();
  return planPrint(docs, s.setup, s.include, {
    drawers: full,
    coverageDrawers: s.printScope === 'selected' ? full.filter((d) => docs.some((p) => p.id === d.id)) : undefined,
    printed: s.printed,
    onlyChanged: s.onlyChanged,
    onlyParts: pick.context === pieceContext(s) ? pick.ids ?? undefined : undefined,
  });
}

beforeEach(() => { state().resetAll(); clearPrintPieces(); });

describe.each(kinds)('%s standalone attachments', (kind) => {
  it('Print this routes a bin directly to printable plates without changing its board', () => {
    board(kind);
    const original = state().drawer;
    state().setInclude({ bins: false });
    useStore.setState({ onlyChanged: true });
    selectPrintPieces([]);
    printAttachments(['bin-a']);
    expect(state().ui.tab).toBe('print');
    expect(state().printScope).toBe('selected');
    expect(state().include.bins).toBe(true);
    expect(state().onlyChanged).toBe(false);
    expect(usePrintPieces.getState().ids).toBeNull();
    expect(state().drawer).toBe(original);
    expect(printDrawers(state())[0].drawer.haveBaseplate).toBe(true);
    const printed = placements(job());
    expect(printed.map((p) => p.attachment)).toEqual(['bin-a']);
    expect(printed.every((p) => p.kind === 'attachment')).toBe(true);
  });

  it('Print selected includes the complete fit test and container companion parts', () => {
    board(kind);
    printAttachments(['bin-a', 'fit', 'box']);
    const printed = placements(job());
    expect(new Set(printed.map((p) => p.attachment))).toEqual(new Set(['bin-a', 'fit', 'box']));
    expect(printed.filter((p) => p.attachment === 'fit')).toHaveLength(3);
    expect(printed.filter((p) => p.attachment === 'box').length).toBeGreaterThan(1);
    expect(printed.every((p) => p.kind === 'attachment')).toBe(true);
    expect(state().drawer.attachments).toHaveLength(5);
  });

  it('selected scope follows attachment selection, ignoring stale bin selection', () => {
    board(kind);
    state().setPrintScope('selected');
    state().setUI({ selectedBinId: 'stale', selectedBinIds: ['stale'], selectedAttachment: 'bin-a', selectedAttachments: ['bin-a'] });
    const previous = pieceContext(state());
    expect(selectedPrintIds(state())).toEqual(['bin-a']);
    expect(placements(job()).every((p) => p.attachment === 'bin-a')).toBe(true);
    state().setUI({ selectedAttachment: 'bin-b', selectedAttachments: ['bin-b'] });
    expect(pieceContext(state())).not.toBe(previous);
    expect(placements(job()).every((p) => p.attachment === 'bin-b')).toBe(true);
    state().setUI({ selectedAttachment: null, selectedAttachments: [] });
    expect(placements(job())).toEqual([]);
  });

  it('keeps a successful unselected identical bin reserved while recording a selected failure', () => {
    board(kind);
    const full = job();
    const a = placements(full).find((p) => p.attachment === 'bin-a')!;
    const b = placements(full).find((p) => p.attachment === 'bin-b')!;
    const recorded = recordParts(NO_PRINTS, full, [a.key], 'printed', 1);
    useStore.setState({ printed: recorded });
    printAttachments(['bin-b']);
    const one = job();
    expect(one.printed).toEqual([]);
    expect(placements(one).map((p) => p.attachment)).toEqual(['bin-b']);
    const failed = recordParts(recorded, one, [b.key], 'failed', 2);
    expect(coveredParts(full, failed)).toEqual(new Set([a.key]));
  });
});

it('includes Skådis hook lock keys when printing the hook alone', () => {
  board('skadis');
  printAttachments(['hook']);
  const parts = placements(job());
  expect(parts.some((p) => p.name.includes('Lock key'))).toBe(true);
  expect(parts.every((p) => p.attachment === 'hook')).toBe(true);
});

it('wall grids keep selecting Gridfinity bins and their lids rather than board attachments', () => {
  state().setDrawer({ enclosure: 'wall' });
  useStore.setState({ bins: [
    { id: 'a', x: 0, y: 0, opts: { ...DEFAULT_BIN, lid: true } },
    { id: 'b', x: 1, y: 0, opts: DEFAULT_BIN },
  ] });
  state().setPrintScope('selected');
  state().setUI({ selectedBinId: 'a', selectedBinIds: ['a'], selectedAttachment: 'stale', selectedAttachments: ['stale'] });
  expect(selectedPrintIds(state())).toEqual(['a']);
  expect(placements(job()).map((p) => p.key).sort()).toEqual(['bin:a', 'lid:a']);
});

describe.each([undefined, 'case', 'wall', 'spacers'] as const)('%s standalone Gridfinity bins', (enclosure) => {
  it('Print just this includes its lid and clears previous exclusion, printed-only and piece filters', () => {
    state().setDrawer({ enclosure: enclosure === 'spacers' ? undefined : enclosure, fill: enclosure === 'spacers' ? 'spacers' : 'solid' });
    useStore.setState({ bins: [
      { id: 'a', x: 0, y: 0, opts: { ...DEFAULT_BIN, lid: true } },
      { id: 'b', x: 1, y: 0, opts: DEFAULT_BIN },
    ] });
    const full = job();
    useStore.setState({ printed: recordParts(NO_PRINTS, full, ['bin:a', 'lid:a'], 'printed', 1), onlyChanged: true });
    state().setInclude({ bins: false });
    selectPrintPieces([]);
    const original = state().drawer;
    printBins(['a']);
    expect(state().drawer).toBe(original);
    expect(state().include.bins).toBe(true);
    expect(state().onlyChanged).toBe(false);
    expect(state().ui.tab).toBe('print');
    expect(state().ui.selectedBinId).toBe('a');
    expect(usePrintPieces.getState().ids).toBeNull();
    expect(placements(job()).map((p) => p.key).sort()).toEqual(['bin:a', 'lid:a']);
  });
});
