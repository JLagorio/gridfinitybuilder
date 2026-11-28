import { beforeEach, describe, expect, it } from 'vitest';
import { cleanAttachments } from '../src/lib/enclosureOptions';
import { DEFAULT_SKADIS } from '../src/lib/geometry/skadis';
import type { MountCtx, PlacedAttachment } from '../src/lib/wall';
import type { WallBoard } from '../src/lib/wall/plan';
import { placeAttachments } from '../src/lib/wall/place';
import { history, projectFile, useStore } from '../src/state/store';
import {
  bringAttachmentToFront,
  copyAttachments,
  duplicateAttachments,
  pasteAttachments,
  selectAttachments,
  selectedAttachmentIds,
  sendAttachmentToBack,
  updateAttachment,
} from '../src/state/wall';

const CTX: MountCtx = { t: 5, slotW: 5.1, slotL: 15.3, pitch: 20, fit: 'normal', behind: 20 };
const board: WallBoard = { W: 400, H: 300, ctx: CTX, outlines: [], front: 25, slots: [] };
for (let x = 20; x < board.W; x += 20)
  for (let y = 20; y < board.H; y += 20)
    if ((x + y) % 40 === 0) board.slots.push([x, y]);

const attachment = (id: string, more: Partial<PlacedAttachment> = {}): PlacedAttachment => ({
  id, type: 'bin', x: 100, y: 100, opts: {}, name: id, ...more,
});

describe('intentional attachment footprint overlaps', () => {
  it.each([
    [undefined, undefined, true],
    [false, false, true],
    [true, undefined, false],
    [undefined, true, false],
    [true, true, false],
  ])('overlap flags %s and %s produce warning %s', (first, second, warned) => {
    const { warnings, placed } = placeAttachments([
      attachment('a', { allowOverlap: first }), attachment('b', { allowOverlap: second }),
    ], board);
    expect(warnings.some((w) => w.includes('overlap.'))).toBe(warned);
    expect(placed.every((p) => p.ok)).toBe(true);
  });

  it('only waives overlaps involving the flagged attachment', () => {
    const { warnings } = placeAttachments([
      attachment('a', { allowOverlap: true }), attachment('b'), attachment('c'),
    ], board);
    expect(warnings).toEqual(['b and c overlap.']);
  });

  it('retains missing mounts, frame and behind-board warnings for an intentional overlap', () => {
    const cramped = { ...board, rim: 30, ctx: { ...CTX, behind: 0 } };
    const { warnings, placed } = placeAttachments([
      attachment('a', { x: 20, y: 20, allowOverlap: true }), attachment('b', { x: 20, y: 20 }),
    ], cramped);
    expect(placed.every((p) => !p.ok)).toBe(true);
    expect(placed.every((p) => p.fit !== null)).toBe(true);
    expect(warnings.filter((w) => w.includes("mounts don't all find slots"))).toHaveLength(2);
    expect(warnings.filter((w) => w.includes('stands on the frame'))).toHaveLength(2);
    expect(warnings.some((w) => w.includes('behind the board'))).toBe(true);
    expect(warnings.some((w) => w.includes('overlap.'))).toBe(false);
  });

  it('cannot make an attachment fit on a board without mounting slots', () => {
    const { placed, warnings } = placeAttachments([attachment('a', { allowOverlap: true })], { ...board, slots: [] });
    expect(placed[0].ok).toBe(false);
    expect(placed[0].fit).toBeNull();
    expect(warnings.some((w) => w.includes("doesn't fit anywhere"))).toBe(true);
  });

  it('accepts only an explicit true in saved data', () => {
    const saved = cleanAttachments([
      attachment('a', { allowOverlap: true }),
      attachment('b', { allowOverlap: false }),
      attachment('c'),
      { ...attachment('d'), allowOverlap: 'true' },
      { ...attachment('e'), allowOverlap: 1 },
    ]);
    expect(saved.map((a) => a.allowOverlap === true)).toEqual([true, false, false, false, false]);
  });
});

describe('overlap setting and drawing order in the project', () => {
  const state = () => useStore.getState();
  const list = () => state().drawer.attachments ?? [];
  const order = () => list().map((a) => a.id);

  beforeEach(() => {
    state().resetAll();
    state().addDrawer('Board', { skadis: true });
    state().setDrawer({
      skadis: { ...DEFAULT_SKADIS, width: 400, height: 300 },
      attachments: [attachment('a'), attachment('b', { x: 220 }), attachment('c', { y: 220 })],
    });
    history.clear();
  });

  it('changing intentional overlap is one undoable edit', () => {
    updateAttachment('a', { allowOverlap: true });
    expect(list()[0].allowOverlap).toBe(true);
    expect(history.undo()).toBe(true);
    expect(list()[0].allowOverlap).toBeUndefined();
    expect(history.canUndo()).toBe(false);
    expect(history.redo()).toBe(true);
    expect(list()[0].allowOverlap).toBe(true);
  });

  it('moves drawing order to front and back with independent undo steps, preserving selection and geometry', () => {
    selectAttachments(['b', 'a']);
    const original = structuredClone(list());
    bringAttachmentToFront('a');
    expect(order()).toEqual(['b', 'c', 'a']);
    expect(placeAttachments(list(), board).placed.map((p) => p.id)).toEqual(['b', 'c', 'a']);
    sendAttachmentToBack('c');
    expect(order()).toEqual(['c', 'b', 'a']);
    expect(selectedAttachmentIds()).toEqual(['b', 'a']);
    expect([...list()].sort((a, b) => a.id.localeCompare(b.id))).toEqual(original);
    expect(history.undo()).toBe(true);
    expect(order()).toEqual(['b', 'c', 'a']);
    expect(history.undo()).toBe(true);
    expect(order()).toEqual(['a', 'b', 'c']);
    expect(history.canUndo()).toBe(false);
    expect(history.redo()).toBe(true);
    expect(order()).toEqual(['b', 'c', 'a']);
  });

  it('does not add undo steps for missing attachments or an order already at an edge', () => {
    sendAttachmentToBack('a');
    bringAttachmentToFront('c');
    sendAttachmentToBack('missing');
    bringAttachmentToFront('missing');
    expect(order()).toEqual(['a', 'b', 'c']);
    expect(history.canUndo()).toBe(false);
  });

  it('round trips the intentional overlap and drawing order through a project file', () => {
    updateAttachment('a', { allowOverlap: true });
    bringAttachmentToFront('a');
    const file = JSON.parse(JSON.stringify(projectFile(state())));
    state().resetAll();
    state().loadProject(file);
    expect(order()).toEqual(['b', 'c', 'a']);
    expect(list()[2].allowOverlap).toBe(true);
    expect(list()[0].allowOverlap).toBeUndefined();
  });

  it('copies and duplicates retain intentional overlap', () => {
    updateAttachment('a', { allowOverlap: true });
    copyAttachments(['a']);
    const pasted = pasteAttachments(board);
    const duplicated = duplicateAttachments(['a'], board);
    expect(pasted).toHaveLength(1);
    expect(duplicated).toHaveLength(1);
    for (const id of [...pasted, ...duplicated]) expect(list().find((a) => a.id === id)?.allowOverlap).toBe(true);
  });
});
