import { beforeEach, describe, expect, it } from 'vitest';
import { STANDALONE_SYSTEMS, standaloneWall } from '../src/lib/standalone';
import { planJob } from '../src/lib/project';
import { configureStandalone, createStandaloneDrawer } from '../src/state/standalone';
import { allDrawers, history, projectFile, projectOf, useStore } from '../src/state/store';
import { selectPrintPieces, usePrintPieces } from '../src/state/printPieces';

const s = () => useStore.getState();
const job = () => planJob(projectOf(s()));
const printed = () => { const j = job(); return j.plates.flatMap((p) => p.placements.map((part) => j.parts[part.key])); };

beforeEach(() => { s().resetAll(); history.clear(); });

describe.each(STANDALONE_SYSTEMS)('standalone $label creation', ({ value: system }) => {
  it('adds the right starter without changing existing work or exporting a board', () => {
    s().setDrawer({ width: 423, fill: 'spacers', halfGrid: true });
    s().addBin(0, 0, 1, 1);
    s().setNewBin({ container: 'vase', fitClearance: 0.15 });
    const before = structuredClone(allDrawers(s())[0]);
    s().setInclude({ bins: false });
    s().setPrintScope('all');
    useStore.setState({ onlyChanged: true });
    selectPrintPieces(['old-piece']);
    const id = createStandaloneDrawer(system);
    expect(s().activeDrawerId).toBe(id);
    expect(allDrawers(s())[0]).toEqual(before);
    expect(s().drawer).toMatchObject({ haveBaseplate: true, mode: 'grid', height: 0, fill: 'solid', gridX: 6, gridY: 5 });
    expect(s().drawer.halfGrid).toBeUndefined();
    expect(s().printScope).toBe('active');
    expect(s().onlyChanged).toBe(false);
    expect(usePrintPieces.getState().ids).toBeNull();
    expect(s().ui.tab).toBe('bins');
    expect(printed().length).toBeGreaterThan(0);
    expect(printed().every((p) => p.kind === (standaloneWall(system) ? 'attachment' : 'bin'))).toBe(true);
    if (standaloneWall(system)) {
      expect(s().drawer.attachments).toHaveLength(1);
      expect(s().ui.selectedAttachment).toBe(s().drawer.attachments![0].id);
      expect(job().drawers[0].enclosure!.wall!.placed[0].ok).toBe(true);
      expect(job().drawers[0].enclosure!.wall!.board.ctx.native?.kind).toBe(system === 'skadis' ? undefined : system);
    } else {
      expect(s().bins).toHaveLength(1);
      expect(s().ui.selectedBinId).toBe(s().bins[0].id);
      expect(s().bins[0].opts.holes).toBe(system === 'wall' ? 'magnets' : 'none');
      expect(s().bins[0].opts.container).toBeUndefined();
      expect(s().bins[0].opts.fitClearance).toBeUndefined();
    }
  });

  it('keeps the same compatible geometry as bins on a printed board and round-trips the intent', () => {
    createStandaloneDrawer(system);
    const keys = printed().map((p) => p.meshKey).sort();
    const p = projectOf(s());
    const withBoard = planJob({ ...p, drawer: { ...p.drawer, haveBaseplate: undefined } });
    const bodies = Object.values(withBoard.parts).filter((part) => part.kind === (standaloneWall(system) ? 'attachment' : 'bin'));
    expect(bodies.map((part) => part.meshKey).sort()).toEqual(keys);
    s().loadProject(JSON.parse(JSON.stringify(projectFile(s()))));
    expect(s().drawer.haveBaseplate).toBe(true);
    expect(printed().map((part) => part.meshKey).sort()).toEqual(keys);
  });

  it('creates a starter that fits an 80 mm custom printer', () => {
    s().setSetup({ printerId: 'custom', bedW: 80, bedD: 80, maxH: 80, plateMargin: 5, printers: undefined });
    createStandaloneDrawer(system);
    const j = job();
    const parts = Object.values(j.parts).filter((p) => p.kind === (standaloneWall(system) ? 'attachment' : 'bin'));
    expect(parts.length).toBeGreaterThan(0);
    expect(new Set(printed().map((p) => p.key))).toEqual(new Set(parts.map((p) => p.key)));
  });
});

it('undoes the whole new standalone drawer in one step', () => {
  s().setDrawer({ width: 437 });
  const before = structuredClone(allDrawers(s()));
  const active = s().activeDrawerId;
  createStandaloneDrawer('multiboard');
  expect(history.undo()).toBe(true);
  expect(s().activeDrawerId).toBe(active);
  expect(allDrawers(s())).toEqual(before);
  expect(history.redo()).toBe(true);
  expect(s().drawer.enclosure).toBe('multiboard');
  expect(s().drawer.attachments).toHaveLength(1);
});

it('supports guided setup without a starter', () => {
  configureStandalone('opengrid', false);
  expect(s().drawer.haveBaseplate).toBe(true);
  expect(s().drawer.attachments ?? []).toEqual([]);
  expect(printed()).toEqual([]);
});

it('leaves the existing project intact when the printer cannot fit the native mounts', () => {
  s().setSetup({ printerId: 'custom', bedW: 20, bedD: 20, maxH: 10, plateMargin: 5 });
  const before = structuredClone(projectFile(s()));
  expect(() => createStandaloneDrawer('opengrid')).toThrow('too small');
  expect(projectFile(s())).toEqual(before);
});
