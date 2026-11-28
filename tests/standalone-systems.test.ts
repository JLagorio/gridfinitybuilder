import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { DEFAULT_BASEPLATE } from '../src/lib/geometry/baseplate';
import { DEFAULT_BIN } from '../src/lib/geometry/bin';
import { DEFAULT_SKADIS, NEW_SKADIS } from '../src/lib/geometry/skadisOptions';
import { DEFAULT_DRAWER, type DrawerInput } from '../src/lib/layout/drawer';
import { DEFAULT_SETUP } from '../src/lib/layout/plan';
import { assemblyMaps, planPrint, type NamedDrawer, type PrintJob } from '../src/lib/project';
import { billOfMaterials } from '../src/lib/bom';
import { exportPlatesZip } from '../src/lib/export/threemf';
import { exportBambuProject } from '../src/lib/export/bambu';
import { exportPlatesStlZip } from '../src/lib/export/stl';
import { drawerAssemblies, exportPlatesStepZip } from '../src/lib/export/step';
import type { MeshData } from '../src/lib/geometry/kernel';
import '../src/lib/gridBoardPlan';

const ALL = { baseplate: true, bins: true };
const CONTENTS = { baseplate: false, bins: true };
const doc = (drawer: Partial<DrawerInput>): NamedDrawer => ({
  id: 'one', name: 'Standalone', drawer: { ...DEFAULT_DRAWER, ...drawer },
  baseplate: { ...DEFAULT_BASEPLATE, connector: 'bowtie', magnets: true, screws: true },
  bins: [{ id: 'bin', x: 0, y: 0, opts: { ...DEFAULT_BIN, lid: true, holes: 'magnets' } }],
});
const printed = (j: PrintJob) => j.plates.flatMap((p) => p.placements.map((q) => j.parts[q.key]));
const tetrahedron: MeshData = {
  positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]),
  indices: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]),
};

describe('printing contents without their supporting system', () => {
  it.each([
    ['Gridfinity', {}],
    ['carry case', { mode: 'grid', gridX: 12, gridY: 4, enclosure: 'case', carryCase: { height: 90, feet: 'printed' } }],
    ['wall grid and French cleat', { mode: 'grid', gridX: 4, gridY: 3, enclosure: 'wall', wallMount: { cleat: true } }],
    ['spacer strips', { width: 330, depth: 250, fill: 'spacers' }],
  ] as const)('%s excludes support parts, hardware and assembly instructions', (_, drawer) => {
    const d = doc(drawer);
    const j = planPrint([d], DEFAULT_SETUP, CONTENTS);
    expect(new Set(printed(j).map((p) => p.kind))).toEqual(new Set(['bin', 'lid']));
    expect(j.drawers[0].steps).toEqual([]);
    expect(assemblyMaps(j)).toEqual({});
    expect(billOfMaterials(j).hardware).toEqual([{ item: 'Magnets 6 × 2 mm (bins)', count: 4 }]);
    const files = unzipSync(exportPlatesZip(j, DEFAULT_SETUP, () => tetrahedron));
    expect(Object.keys(files).some((n) => n.startsWith('assembly-map'))).toBe(false);
    const readme = strFromU8(files['README.txt']);
    expect(readme).toContain('not included in this print: just bins');
    expect(readme).not.toMatch(/pieces are numbered|Push.*key|French cleat: screw|bigger than is practical/);
    // The explicitly full CAD assembly still includes its reference baseplate.
    expect(drawerAssemblies(j, [d])[0].items.some((p) => j.meshes[p.meshKey].kind === 'piece')).toBe(true);
  });

  it('keeps bin fit warnings while suppressing support manufacturing warnings', () => {
    const d = doc({ mode: 'grid', gridX: 12, gridY: 4, enclosure: 'case', carryCase: { height: 20 } });
    d.bins[0].opts.heightUnits = 12;
    const full = planPrint([d], DEFAULT_SETUP, ALL);
    expect(full.warnings.some((s) => /bigger than is practical/.test(s))).toBe(true);
    const j = planPrint([d], DEFAULT_SETUP, CONTENTS);
    expect(j.warnings.some((s) => /bigger than is practical/.test(s))).toBe(false);
    expect(j.warnings.some((s) => /taller than the case/.test(s))).toBe(true);
  });

  it('does not warn that an excluded baseplate cannot be split onto the printer', () => {
    const d = doc({ mode: 'grid', gridX: 3, gridY: 3 });
    const setup = { ...DEFAULT_SETUP, bedW: 40, bedD: 40, plateMargin: 5 };
    expect(planPrint([d], setup, ALL).warnings.some((s) => /split the baseplate/.test(s))).toBe(true);
    const j = planPrint([d], setup, CONTENTS);
    expect(j.warnings.some((s) => /split the baseplate/.test(s))).toBe(false);
    expect(j.warnings.some((s) => /larger than the print bed/.test(s))).toBe(true);
  });
});

describe.each(['skadis', 'opengrid', 'multiboard'] as const)('%s attachments without the board', (kind) => {
  const board = (): NamedDrawer => ({ ...doc({ enclosure: kind,
    skadis: { ...DEFAULT_SKADIS, width: 400, height: 400, covers: true, screw: 6 },
    opengrid: { maxTile: 1 }, multiboard: { maxTile: 1 },
    attachments: [
      { id: 'hook', type: 'hook', x: 60, y: 100, opts: {}, lock: true },
      { id: 'cleat', type: 'cleatStrip', x: 180, y: 140, opts: { hanger: true } },
    ],
  }), bins: [] });

  it.each([false, true])('prints attachments and companions with haveBaseplate=%s', (have) => {
    const d = board();
    if (have) d.drawer.haveBaseplate = true;
    else expect(planPrint([d], DEFAULT_SETUP, ALL).warnings.join()).toMatch(/Screw covers need|no room for a screw|seams aren’t joined/);
    const j = planPrint([d], DEFAULT_SETUP, CONTENTS);
    expect(printed(j).every((p) => p.kind === 'attachment')).toBe(true);
    expect(printed(j).map((p) => p.key)).toContain('att:cleat:hanger');
    expect(printed(j).some((p) => p.key.includes('lock'))).toBe(kind === 'skadis');
    expect(j.warnings.join()).not.toMatch(/Screw covers need|no room for a screw|seams aren’t joined/);
    expect(j.drawers[0].steps).toEqual([]);
    expect(assemblyMaps(j)).toEqual({});
    expect(billOfMaterials(j).hardware).toEqual([{ item: 'Screws M4 (cleat hanger)', count: 2, note: 'to fix your holder to it' }]);

    const asked = new Set<string>();
    const mesh = (key: string) => { asked.add(key); return tetrahedron; };
    const files = unzipSync(exportPlatesZip(j, DEFAULT_SETUP, mesh));
    exportBambuProject(j, DEFAULT_SETUP, mesh);
    exportPlatesStlZip(j, mesh);
    exportPlatesStepZip(j, mesh);
    expect([...asked].every((key) => ['attachment', 'attachmentPart'].includes(j.meshes[key].kind))).toBe(true);
    expect(Object.keys(files).some((n) => n.startsWith('assembly-map'))).toBe(false);
    const readme = strFromU8(files['README.txt']);
    expect(readme).toContain('just attachments');
    expect(readme).not.toMatch(/pieces are numbered|Screw it to the wall|Push a connector/);
  });

  if (kind !== 'skadis') it('preserves native openings and mounting positions when the existing board is no longer split for printing', () => {
    const d = board();
    const before = planPrint([d], DEFAULT_SETUP, CONTENTS).drawers[0].enclosure!.wall!;
    const after = planPrint([{ ...d, drawer: { ...d.drawer, haveBaseplate: true } }], DEFAULT_SETUP, CONTENTS).drawers[0].enclosure!.wall!;
    expect(after.board.slots).toEqual(before.board.slots);
    expect(after.board.ctx).toEqual(before.board.ctx);
    expect(after.placed).toEqual(before.placed);
  });
});

describe('existing Skådis mounting surface', () => {
  it.each(['rect', 'hex'] as const)('keeps automatic %s tile dimensions and attachment anchors', (shape) => {
    const d = { ...doc({ enclosure: 'skadis', skadis: { ...NEW_SKADIS, shape }, attachments: [{ id: 'hook', type: 'hook', x: 60, y: 100, opts: {} }] }), bins: [] };
    const before = planPrint([d], DEFAULT_SETUP, CONTENTS).drawers[0].enclosure!;
    const after = planPrint([{ ...d, drawer: { ...d.drawer, haveBaseplate: true } }], DEFAULT_SETUP, CONTENTS).drawers[0].enclosure!;
    expect(after.box).toEqual(before.box);
    expect(after.wall!.board).toEqual(before.wall!.board);
    expect(after.wall!.placed).toEqual(before.wall!.placed);
    expect(after.wall!.placed[0].ok).toBe(true);
    expect(after.box!.x1).toBeLessThan(300);
  });

  it('keeps a continuous existing board larger than the bed, including slots at potential print seams', () => {
    const d = { ...doc({ enclosure: 'skadis', haveBaseplate: true, skadis: DEFAULT_SKADIS,
      attachments: [{ id: 'hook', type: 'hook', x: 180, y: 100, opts: {} }],
    }), bins: [] };
    const j = planPrint([d], DEFAULT_SETUP, CONTENTS);
    expect(j.plan.pieces).toHaveLength(1);
    expect(j.drawers[0].enclosure!.box).toMatchObject({ x1: 560, y1: 560 });
    expect(j.drawers[0].enclosure!.wall!.placed[0]).toMatchObject({ x: 180, y: 100, ok: true });
    expect(j.warnings).toEqual([]);
  });

  it('accepts an explicitly sized existing tile larger than the print bed', () => {
    const d = { ...doc({ enclosure: 'skadis', haveBaseplate: true, skadis: { ...NEW_SKADIS, tileSize: 400 },
      attachments: [{ id: 'hook', type: 'hook', x: 60, y: 100, opts: {} }],
    }), bins: [] };
    const j = planPrint([d], DEFAULT_SETUP, CONTENTS);
    expect(j.drawers[0].enclosure!.box).toMatchObject({ x1: 400, y1: 400 });
    expect(j.drawers[0].enclosure!.wall!.placed[0].ok).toBe(true);
    expect(j.plates).not.toHaveLength(0);
  });

  it('keeps automatic hexagons filling a wall space the same size', () => {
    const d = { ...doc({ enclosure: 'skadis', skadis: { ...DEFAULT_SKADIS, shape: 'hex' },
      attachments: [{ id: 'hook', type: 'hook', x: 100, y: 140, opts: {} }],
    }), bins: [] };
    const before = planPrint([d], DEFAULT_SETUP, CONTENTS).drawers[0].enclosure!;
    const after = planPrint([{ ...d, drawer: { ...d.drawer, haveBaseplate: true } }], DEFAULT_SETUP, CONTENTS).drawers[0].enclosure!;
    expect(after.box).toEqual(before.box);
    expect(after.wall!.board).toEqual(before.wall!.board);
    expect(after.wall!.placed).toEqual(before.wall!.placed);
  });
});
