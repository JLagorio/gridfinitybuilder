import { describe, expect, it } from 'vitest';
import { DEFAULT_BIN } from '../src/lib/geometry/bin';
import { DEFAULT_BASEPLATE } from '../src/lib/geometry/baseplate';
import { DEFAULT_DRAWER } from '../src/lib/layout/drawer';
import { DEFAULT_SETUP } from '../src/lib/layout/plan';
import { planPrint, type NamedDrawer, type PrintJob } from '../src/lib/project';
import { allPrintedOn, cleanPrinted, coveredParts, failedPart, markPrinted, NO_PRINTS, partId, printableKeys, recordParts, resetParts } from '../src/lib/printed';
import { decodeProject, encodeProject } from '../src/lib/share';
import { pieceContext } from '../src/state/printPieces';
import { useStore } from '../src/state/store';

const drawer = (id = 'desk'): NamedDrawer => ({
  id, name: id, drawer: { ...DEFAULT_DRAWER, mode: 'grid', gridX: 8, gridY: 6 },
  baseplate: { ...DEFAULT_BASEPLATE, connector: 'bowtie' },
  bins: [
    { id: 'a', x: 0, y: 0, opts: { ...DEFAULT_BIN, lid: true } },
    { id: 'b', x: 1, y: 0, opts: { ...DEFAULT_BIN, lid: true } },
  ],
});
const included = { baseplate: true, bins: true };
const keys = (job: PrintJob) => job.plates.flatMap((p) => p.placements.map((v) => v.key));
const plan = (opts: Parameters<typeof planPrint>[3] = {}, docs = [drawer()]) => planPrint(docs, DEFAULT_SETUP, included, opts);

describe('printing individual pieces', () => {
  it('prints exactly one baseplate tile and keeps its shape and numbering', () => {
    const full = plan();
    const key = keys(full).find((k) => full.parts[k].kind === 'piece')!;
    const one = plan({ onlyParts: [partId(full.parts[key])] });
    expect(keys(one)).toEqual([key]);
    expect(one.parts[key]).toEqual(full.parts[key]);
    expect(one.meshes[one.parts[key].meshKey]).toEqual(full.meshes[full.parts[key].meshKey]);
    expect(one.selectable).toEqual(keys(full));
    expect(one.drawers[0].plan.pieces).toEqual(full.drawers[0].plan.pieces);
  });

  it('can print a lid or connector alone without its bin or the rest of the plate', () => {
    const full = plan();
    for (const kind of ['lid', 'key'] as const) {
      const key = keys(full).find((k) => full.parts[k].kind === kind)!;
      expect(key).toBeTruthy();
      expect(keys(plan({ onlyParts: [partId(full.parts[key])] }))).toEqual([key]);
    }
  });

  it('keeps an empty or stale selection empty instead of accidentally exporting everything', () => {
    expect(keys(plan({ onlyParts: [] }))).toEqual([]);
    expect(keys(plan({ onlyParts: ['desk/bin:deleted'] }))).toEqual([]);
    expect(plan({ onlyParts: [] }).selectable?.length).toBeGreaterThan(0);
  });

  it('uses canonical ids across one-drawer and multi-drawer scopes', () => {
    const single = plan({ onlyParts: ['desk/lid:a'] });
    const multi = plan({ onlyParts: ['desk/lid:a'] }, [drawer(), drawer('garage')]);
    expect(keys(single)).toEqual(['lid:a']);
    expect(keys(multi)).toEqual(['desk/lid:a']);
    expect(single.parts['lid:a'].meshKey).toBe(multi.parts['desk/lid:a'].meshKey);
  });

  it('explicit selection reprints an already printed piece even with Only changed on', () => {
    const full = plan();
    const printed = markPrinted(NO_PRINTS, full, full.plates.map((_, i) => i));
    const one = plan({ printed, onlyChanged: true, onlyParts: ['desk/lid:a'] });
    expect(keys(one)).toEqual(['lid:a']);
    expect(one.printed).toEqual(['lid:a']);
  });

  it('does not claim an unprinted duplicate is printed because its printed neighbour was deselected', () => {
    const full = plan();
    const printed = recordParts(NO_PRINTS, full, ['bin:a'], 'printed', 1);
    const one = plan({ printed, onlyParts: ['desk/bin:b'] });
    expect(one.printed).toEqual([]);
    expect(allPrintedOn(one, printed)).toEqual(new Set(['bin:a']));
  });

  it('honours existing-baseplate exclusion even if its hidden piece id is requested', () => {
    const d = drawer();
    d.drawer.haveBaseplate = true;
    const job = plan({ onlyParts: ['desk/piece:1'] }, [d]);
    expect(keys(job)).toEqual([]);
    expect(printableKeys(job).every((key) => job.parts[key].kind !== 'piece')).toBe(true);
  });
});

describe('partial plate failures', () => {
  it('tracks success and failure separately for identical pieces and reprints only the failure', () => {
    const job = plan();
    let rec = markPrinted(NO_PRINTS, job, job.plates.map((_, i) => i));
    rec = recordParts(rec, { ...job, printed: [...coveredParts(job, rec)] }, ['bin:b'], 'failed', 100);
    expect(failedPart(job.parts['bin:b'], rec)).toBe(true);
    expect(coveredParts(job, rec).has('bin:a')).toBe(true);
    expect(coveredParts(job, rec).has('bin:b')).toBe(false);
    expect(keys(plan({ printed: rec, onlyChanged: true }))).toEqual(['bin:b']);
    const retry = plan({ printed: rec, onlyParts: ['desk/bin:b'] });
    rec = recordParts(rec, retry, ['bin:b'], 'printed', 200);
    expect(failedPart(job.parts['bin:b'], rec)).toBe(false);
    expect(keys(plan({ printed: rec, onlyChanged: true }))).toEqual([]);
    expect(rec.history?.map((h) => h.outcome)).toEqual(['failed', 'printed']);
  });

  it('can reset a piece hidden by Only changed without clearing its successful neighbours', () => {
    const job = plan();
    let rec = markPrinted(NO_PRINTS, job, job.plates.map((_, i) => i));
    const hidden = plan({ printed: rec, onlyChanged: true });
    expect(keys(hidden)).toEqual([]);
    rec = resetParts(rec, hidden, ['lid:a']);
    expect(keys(plan({ printed: rec, onlyChanged: true }))).toEqual(['lid:a']);
  });

  it('keeps an explicit failure pending even if an older identical print is available', () => {
    const job = plan();
    let rec = recordParts(NO_PRINTS, job, ['bin:a', 'bin:b'], 'printed', 1);
    rec = recordParts(rec, job, ['bin:b'], 'failed', 2);
    // A spare print of that exact geometry must not hide an explicitly failed piece.
    const fp = rec.parts['desk/bin:a'];
    rec = { ...rec, counts: { ...rec.counts, [fp]: 10 } };
    expect(coveredParts(job, rec).has('bin:b')).toBe(false);
  });

  it('saves outcomes, timestamps and history through project/share cleaning', () => {
    const job = plan();
    const rec = recordParts(NO_PRINTS, job, ['lid:a'], 'failed', 1234);
    const shared = decodeProject(encodeProject({ printed: rec })) as { printed: unknown };
    expect(cleanPrinted(shared.printed)).toEqual(rec);
    expect(cleanPrinted({ counts: {}, parts: {}, failures: { bad: null }, history: [{ outcome: 'failed', at: 'today', parts: [] }] })).toEqual(NO_PRINTS);
  });

  it('caps recent history while retaining current failure status', () => {
    const job = plan();
    let rec = NO_PRINTS;
    for (let i = 0; i < 120; i++) rec = recordParts(rec, job, ['bin:a'], 'failed', i);
    expect(rec.history).toHaveLength(100);
    expect(rec.history?.[0].at).toBe(20);
    expect(failedPart(job.parts['bin:a'], rec)).toBe(true);
  });
});

describe('selected-bin print coverage', () => {
  const selected = (d: NamedDrawer, id = 'b'): NamedDrawer => ({
    ...d, drawer: { ...d.drawer, haveBaseplate: true }, bins: d.bins.filter((b) => b.id === id),
  });

  it('keeps an unselected identical bin’s successful print reserved', () => {
    const d = drawer();
    const full = plan({}, [d]);
    const rec = recordParts(NO_PRINTS, full, ['bin:a'], 'printed', 1);
    const job = plan({ printed: rec, onlyChanged: true, coverageDrawers: [d] }, [selected(d)]);
    expect(keys(job)).toContain('bin:b');
    expect(job.printed).toEqual([]);
    expect(allPrintedOn(job, rec)).toEqual(new Set());
    expect(job.coverage?.parts.some((p) => p.id === 'desk/bin:a')).toBe(true);
  });

  it('records failure and success inside the filtered scope without changing its hidden neighbour', () => {
    const d = drawer();
    const full = plan({}, [d]);
    let rec = recordParts(NO_PRINTS, full, ['bin:a'], 'printed', 1);
    const job = plan({ printed: rec, coverageDrawers: [d], onlyParts: ['desk/bin:b'] }, [selected(d)]);
    rec = recordParts(rec, job, ['bin:b'], 'failed', 2);
    expect(coveredParts(full, rec)).toEqual(new Set(['bin:a']));
    expect(failedPart(full.parts['bin:b'], rec)).toBe(true);
    rec = resetParts(rec, job, ['bin:b']);
    expect(coveredParts(full, rec)).toEqual(new Set(['bin:a']));
    rec = recordParts(rec, job, ['bin:b'], 'printed', 3);
    expect(coveredParts(full, rec)).toEqual(new Set(['bin:a', 'bin:b']));
    const hidden = plan({ printed: rec, onlyChanged: true, coverageDrawers: [d] }, [selected(d)]);
    expect(hidden.leftOut).toEqual(['bin:b']);
    expect(allPrintedOn(hidden, rec)).toEqual(new Set(['bin:b']));
    rec = resetParts(rec, hidden, ['bin:b']);
    expect(coveredParts(full, rec)).toEqual(new Set(['bin:a']));
  });

  it('still reuses an identical print when its original bin was actually deleted', () => {
    const d = drawer();
    const rec = recordParts(NO_PRINTS, plan({}, [d]), ['bin:a'], 'printed', 1);
    const current = { ...d, bins: d.bins.filter((b) => b.id !== 'a') };
    const job = plan({ printed: rec, onlyChanged: true, coverageDrawers: [current] }, [selected(current)]);
    expect(keys(job)).not.toContain('bin:b');
    expect(job.leftOut).toEqual(['bin:b']);
  });

  it('uses the same canonical ownership across full multi-drawer and selected single-drawer jobs', () => {
    const desk = drawer(), garage = drawer('garage');
    const full = plan({}, [desk, garage]);
    const rec = recordParts(NO_PRINTS, full, ['desk/bin:a', 'garage/bin:a'], 'printed', 1);
    const job = plan({ printed: rec, onlyChanged: true, coverageDrawers: [garage] }, [selected(garage)]);
    expect(keys(job)).toContain('bin:b');
    const next = recordParts(rec, job, ['bin:b'], 'printed', 2);
    expect(coveredParts(full, next)).toEqual(new Set(['desk/bin:a', 'garage/bin:a', 'garage/bin:b']));
  });

  it('changes the manual piece selection context when selected bins change, but not their selection order', () => {
    const state = useStore.getState();
    const scope = { ...state, printScope: 'selected' as const };
    const bins = (primary: string, ids: string[]) => ({ ...scope, ui: { ...scope.ui, selectedBinId: primary, selectedBinIds: ids } });
    expect(pieceContext(bins('a', ['a']))).not.toBe(pieceContext(bins('b', ['b'])));
    expect(pieceContext(bins('a', ['a', 'b']))).toBe(pieceContext(bins('b', ['b', 'a'])));
    expect(pieceContext({ ...bins('a', ['a']), printScope: 'active' })).toBe(pieceContext({ ...bins('b', ['b']), printScope: 'active' }));
  });
});
