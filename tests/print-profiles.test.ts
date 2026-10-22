import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import Module from 'manifold-3d';
import { unzipSync, strFromU8 } from 'fflate';
import { loadProfileCatalog, BAMBU_PROFILE_CATALOG, calibrationClearance, calibrationKey, fitFeedback, processParameters, profileFlow } from '../src/lib/printProfiles';
import { cleanSetup, DEFAULT_SETUP, type PrintSetup } from '../src/lib/layout/plan';
import { jobPrinters, printerSetup } from '../src/lib/layout/fleet';
import { DEFAULT_BIN, buildBin } from '../src/lib/geometry/bin';
import { meshBounds, type Wasm } from '../src/lib/geometry/kernel';
import { buildMesh, DEFAULT_PROJECT, planJob } from '../src/lib/project';
import { DEFAULT_BASEPLATE } from '../src/lib/geometry/baseplate';
import { planTestFit } from '../src/lib/testfit';
import { estimatePlate, sliceStats, STANDARD_PROCESS } from '../src/lib/estimate';
import { exportBambuProject, withPrintProfileSettings, type BambuProfileBundle } from '../src/lib/export/bambu';
import { slotDensity } from '../src/lib/colours';
import { useStore } from '../src/state/store';
import { addPrinter, removePrinter, setPrinterAt } from '../src/state/printers';

let wasm: Wasm;
beforeAll(async () => { await loadProfileCatalog(); wasm = await Module(); wasm.setup(); });
const bundle = (id = 'p2s', nozzle = 0.4): BambuProfileBundle => JSON.parse(readFileSync(`public/bambu/profiles/${id}-${nozzle}.json`, 'utf8'));

describe('compatible print profiles', () => {
  it('keeps defaults and round-trips independent printer profiles and calibrations', () => {
    expect(cleanSetup({})).toEqual(DEFAULT_SETUP);
    const setup: PrintSetup = { ...DEFAULT_SETUP, nozzle: 0.6, profile: { material: 'PETG', process: 'fine' }, printers: [{ ...jobPrinters(DEFAULT_SETUP)[0], instanceId: 'small', nozzle: 0.2, profile: { material: 'PLA', process: 'fine' } }] };
    setup.calibrations = fitFeedback(setup, 0, 'tight', 100);
    const clean = cleanSetup(JSON.parse(JSON.stringify(setup)));
    expect(clean).toEqual(setup);
    expect(printerSetup(clean, 1).nozzle).toBe(0.2);
    expect(printerSetup(clean, 1).profile?.material).toBe('PLA');
    expect(calibrationClearance(clean)).toBe(0.05);
    expect(calibrationClearance(clean, 1)).toBe(0);
    expect(slotDensity(clean, 1)).toBe(1.27);
  });

  it('every offered nozzle uses a real matching machine, process and material', () => {
    expect(Object.keys(BAMBU_PROFILE_CATALOG)).toHaveLength(36);
    for (const [key, cat] of Object.entries(BAMBU_PROFILE_CATALOG)) {
      const data: BambuProfileBundle = JSON.parse(readFileSync(`public/bambu/profiles/${key}.json`, 'utf8'));
      const nozzle = Number(key.slice(key.lastIndexOf('-') + 1));
      const setup = { ...DEFAULT_SETUP, nozzle, profile: { material: 'PETG', process: 'fine' } } as PrintSetup;
      const cfg = JSON.parse(withPrintProfileSettings(data, setup));
      expect(cfg.printer_settings_id).toBe(cat.machine);
      expect(cfg.nozzle_diameter.map(Number)).toContain(nozzle);
      expect(cfg.print_settings_id).toBe(cat.processes.fine.name);
      expect(Number(cfg.layer_height)).toBe(cat.processes.fine.layerHeight);
      expect(cfg.filament_type[0]).toBe('PETG');
      expect(cfg.filament_settings_id[0]).toBe(cat.materials.PETG?.name);
      expect(Number(cfg.nozzle_temperature[0])).toBeGreaterThan(220);
      expect(cfg.filament_self_index.length).toBe(cfg.filament_extruder_variant.length);
    }
  });

  it('exports mixed material slots and actual process settings inside the project', () => {
    const setup: PrintSetup = { ...DEFAULT_SETUP, nozzle: 0.6, profile: { material: 'PETG', process: 'fine' }, filaments: [{ colour: '#FFFFFF' }, { colour: '#000000', material: 'PLA' }] };
    const settings = withPrintProfileSettings(bundle('p2s', 0.6), setup);
    const job = planJob({ ...DEFAULT_PROJECT, setup, bins: [{ id: 'b', x: 0, y: 0, opts: DEFAULT_BIN }], include: { bins: true, baseplate: false } });
    const zip = unzipSync(exportBambuProject(job, setup, (key) => buildMesh(wasm, job.meshes[key]), settings));
    const cfg = JSON.parse(strFromU8(zip['Metadata/project_settings.config']));
    expect(cfg.filament_type).toEqual(['PETG', 'PLA']);
    expect(cfg.filament_settings_id).toHaveLength(2);
    expect(cfg.nozzle_diameter.map(Number)).toContain(0.6);
    expect(Number(cfg.layer_height)).toBe(0.18);
    expect(cfg.filament_self_index).toContain('2');
    expect(cfg.nozzle_temperature.length).toBe(cfg.filament_self_index.length);
  });

  it('rejects unavailable combinations without substituting another material', () => {
    expect(() => withPrintProfileSettings(bundle('a1-mini', 0.2), { ...DEFAULT_SETUP, profile: { material: 'ABS', process: 'standard' } })).toThrow('ABS has no compatible preset');
  });

  it('process and material choices change layer count, duration and extrusion estimates', () => {
    const mesh = buildBin(wasm, { ...DEFAULT_BIN, unitsX: 2, heightUnits: 6 });
    const parts = [{ stats: sliceStats(mesh), w: 84, d: 42 }];
    const standard = estimatePlate(parts, undefined, { profile: DEFAULT_SETUP });
    const fineSetup: PrintSetup = { ...DEFAULT_SETUP, profile: { material: 'PLA', process: 'fine' } };
    const fine = estimatePlate(parts, undefined, { profile: fineSetup });
    const petg = estimatePlate(parts, undefined, { profile: { ...fineSetup, profile: { material: 'PETG', process: 'fine' } } });
    const wide = estimatePlate(parts, undefined, { profile: { ...DEFAULT_SETUP, nozzle: 0.6 } });
    expect(fine.layers).toBeGreaterThan(standard.layers);
    expect(fine.seconds).toBeGreaterThan(standard.seconds);
    expect(petg.seconds).toBeGreaterThan(fine.seconds);
    expect(wide.layers).toBeLessThan(standard.layers);
    for (const p of [standard, fine, petg, wide]) expect(Number.isFinite(p.extruded) && p.extruded > 0).toBe(true);
    expect(processParameters(fineSetup, STANDARD_PROCESS).layerHeight).toBe(0.12);
  });

  it('uses small-nozzle flow after reload and explicit slot material overrides in estimates', () => {
    const small = cleanSetup({ nozzle: 0.2, profile: { material: 'PLA', process: 'standard' } });
    expect(small.profile).toBeUndefined();
    expect(profileFlow(small)).toBe(2);
    const stats = sliceStats(buildBin(wasm, { ...DEFAULT_BIN, unitsX: 2, heightUnits: 5 }));
    const parts = [{ stats, w: 84, d: 42 }];
    const pla = estimatePlate(parts, undefined, { profile: DEFAULT_SETUP });
    const tpu = estimatePlate(parts, undefined, { profile: { ...DEFAULT_SETUP, filaments: [{ colour: '#FFFFFF', material: 'TPU' }] } });
    const explicitPLA = estimatePlate(parts, undefined, { profile: { ...DEFAULT_SETUP, profile: { material: 'TPU', process: 'standard' }, filaments: [{ colour: '#FFFFFF', material: 'PLA' }] } });
    expect(tpu.seconds).toBeGreaterThan(pla.seconds);
    expect(explicitPLA.seconds).toBeLessThan(tpu.seconds);
    const cfg = JSON.parse(withPrintProfileSettings(bundle('p2s', 0.2), small));
    expect(Number(cfg.filament_max_volumetric_speed[0])).toBe(profileFlow(small));
    const explicit = { ...DEFAULT_SETUP, profile: { material: 'PLA' as const, process: 'standard' as const } };
    expect(processParameters(explicit, STANDARD_PROCESS)).toEqual(processParameters(cleanSetup(explicit), STANDARD_PROCESS));
    expect(profileFlow(explicit)).toEqual(profileFlow(cleanSetup(explicit)));
  });
});

describe('remembered physical fit', () => {
  it('migrates old shared fits to independent physical printers, preserving identity through removal and model changes', () => {
    const setup = cleanSetup({ ...DEFAULT_SETUP, printers: [jobPrinters(DEFAULT_SETUP)[0], jobPrinters(DEFAULT_SETUP)[0]], calibrations: { 'p2s|0.4|PLA': { clearance: 0.1, result: 'fits', updatedAt: 10 } } });
    expect(setup.printers![0].instanceId).not.toBe(setup.printers![1].instanceId);
    expect(calibrationClearance(setup, 0)).toBe(0.1);
    expect(calibrationClearance(setup, 1)).toBe(0.1);
    expect(calibrationClearance(setup, 2)).toBe(0.1);
    setup.calibrations = fitFeedback(setup, 1, 'tight', 20);
    expect(calibrationClearance(setup, 1)).toBe(0.15);
    expect(calibrationClearance(setup, 2)).toBe(0.1);
    const survivor = setup.printers![1].instanceId;
    useStore.setState({ setup });
    removePrinter(1);
    expect(useStore.getState().setup.printers![0].instanceId).toBe(survivor);
    expect(calibrationClearance(useStore.getState().setup, 1)).toBe(0.1);
    setPrinterAt(1, { printerId: 'a1' });
    expect(calibrationClearance(useStore.getState().setup, 1)).toBe(0);
    setPrinterAt(1, { printerId: 'p2s' });
    expect(calibrationClearance(useStore.getState().setup, 1)).toBe(0.1);
    addPrinter();
    expect(useStore.getState().setup.printers![1].instanceId).not.toBe(survivor);
    expect(calibrationClearance(useStore.getState().setup, 2)).toBe(0);
    const reloaded = cleanSetup(JSON.parse(JSON.stringify(useStore.getState().setup)));
    expect(calibrationClearance(reloaded, 1)).toBe(0.1);
    expect(calibrationClearance(reloaded, 2)).toBe(0);
    useStore.getState().resetAll();
  });

  it('changes only generated feet and shares the same fit with the test kit', () => {
    const setup: PrintSetup = { ...DEFAULT_SETUP, calibrations: { [calibrationKey(DEFAULT_SETUP)]: { clearance: 0.15, result: 'fits', updatedAt: 100 } } };
    const base = { ...DEFAULT_PROJECT, bins: [{ id: 'b', x: 0, y: 0, opts: DEFAULT_BIN }] };
    const before = planJob(base);
    const after = planJob({ ...base, setup });
    const oldSpec = Object.values(before.meshes).find((s) => s.kind === 'bin')!;
    const spec = Object.values(after.meshes).find((s) => s.kind === 'bin')!;
    expect(spec.key).not.toBe(oldSpec.key);
    const oldPieces = Object.values(before.meshes).filter((s) => s.kind === 'piece').map((s) => s.key);
    expect(Object.values(after.meshes).filter((s) => s.kind === 'piece').map((s) => s.key)).toEqual(oldPieces);
    const original = buildMesh(wasm, oldSpec);
    const adjusted = buildMesh(wasm, spec);
    expect(meshBounds(adjusted)).toEqual(meshBounds(original));
    const widthAt = (mesh: typeof adjusted, z: number) => { const xs: number[] = []; for (let i = 0; i < mesh.positions.length; i += 3) if (Math.abs(mesh.positions[i + 2] - z) < 0.01) xs.push(mesh.positions[i]); return Math.max(...xs) - Math.min(...xs); };
    expect(widthAt(original, 0) - widthAt(adjusted, 0)).toBeCloseTo(0.3, 4);
    const kit = planTestFit(DEFAULT_BASEPLATE, DEFAULT_BIN, setup);
    expect(Object.values(kit.meshes).find((s) => s.kind === 'bin')?.key).toBe(spec.key);
    for (const baseStyle of ['standard', 'lite', 'efficient'] as const) for (const clearance of [-0.2, 0.2]) {
      const mesh = buildBin(wasm, { ...DEFAULT_BIN, base: baseStyle, fitClearance: clearance });
      expect(meshBounds(mesh)).toEqual(meshBounds(buildBin(wasm, { ...DEFAULT_BIN, base: baseStyle })));
      const solid = wasm.Manifold.ofMesh(new wasm.Mesh({ numProp: 3, vertProperties: mesh.positions, triVerts: mesh.indices }));
      expect(solid.status()).toBe('NoError'); expect(solid.volume()).toBeGreaterThan(0); solid.delete();
    }
  });

  it('bounds feedback, preserves an accepted result and selects the baseplate printer in a fleet', () => {
    let setup: PrintSetup = { ...DEFAULT_SETUP };
    for (let i = 0; i < 20; i++) setup = { ...setup, calibrations: fitFeedback(setup, 0, 'tight', i) };
    expect(calibrationClearance(setup)).toBe(0.2);
    setup.calibrations = fitFeedback(setup, 0, 'fits', 100);
    expect(calibrationClearance(setup)).toBe(0.2);
    setup.printers = [{ ...jobPrinters(DEFAULT_SETUP)[0], nozzle: 0.6 }];
    setup.baseplatePrinter = 1;
    setup.calibrations = fitFeedback(setup, 1, 'loose', 101);
    const job = planJob({ ...DEFAULT_PROJECT, setup, bins: [{ id: 'b', x: 0, y: 0, opts: DEFAULT_BIN }] });
    expect(job.layout.binFitClearance).toBe(-0.05);
    expect(planTestFit(DEFAULT_BASEPLATE, DEFAULT_BIN, setup).layout.binFitClearance).toBe(-0.05);
  });
});
