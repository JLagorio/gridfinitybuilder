import type { PrintSetup } from './layout/plan';

export type ProfileMaterial = 'PLA' | 'PLA Matte' | 'PLA Silk' | 'PETG' | 'ABS' | 'ASA' | 'TPU';
export type ProcessQuality = 'standard' | 'fine' | 'draft';
export interface PrintProfileChoice { material: ProfileMaterial; process: ProcessQuality }
export interface FitCalibration { clearance: number; result: 'tight' | 'fits' | 'loose'; updatedAt: number }
export type FitCalibrations = Record<string, FitCalibration>;
export interface ProcessParameters {
  layerHeight: number; wallLoops: number; topLayers: number; bottomLayers: number; infill: number;
  width: { outer: number; inner: number; sparse: number; solid: number; top: number; first: number; bridge: number };
  speed: { outer: number; inner: number; sparse: number; solid: number; top: number; bridge: number; first: number; firstInfill: number; travel: number };
  accel: { default: number; outer: number; top: number; first: number; travel: number };
  minLayerTime: number;
}
export interface CatalogEntry {
  machine: string;
  processes: Record<ProcessQuality, Omit<ProcessParameters, 'minLayerTime'> & { name: string }>;
  materials: Partial<Record<ProfileMaterial, { name: string; flow: number; minLayerTime: number }>>;
}
export const BAMBU_PROFILE_CATALOG: Record<string, CatalogEntry> = {};
let loading: Promise<void> | undefined;
/** Catalog is needed only in Print; geometry/calibration planning stays small on first load. */
export function loadProfileCatalog(): Promise<void> {
  return loading ??= import('./bambuProfileCatalog.json').then((m) => { Object.assign(BAMBU_PROFILE_CATALOG, m.default); }).catch((e) => { loading = undefined; throw e; });
}
export const PROFILE_MATERIALS: ProfileMaterial[] = ['PLA', 'PLA Matte', 'PLA Silk', 'PETG', 'ABS', 'ASA', 'TPU'];
export const PROCESS_QUALITIES: ProcessQuality[] = ['standard', 'fine', 'draft'];
export const DEFAULT_PROFILE: PrintProfileChoice = { material: 'PLA', process: 'standard' };
export type ProfileSetup = { printerId?: string; nozzle?: number; profile?: PrintProfileChoice; filaments?: PrintSetup['filaments']; instanceId?: string };
export const profileOf = (s: ProfileSetup): PrintProfileChoice => s.profile ?? DEFAULT_PROFILE;
export const profileCatalog = (s: ProfileSetup): CatalogEntry | undefined => BAMBU_PROFILE_CATALOG[`${s.printerId}-${s.nozzle ?? 0.4}`];

export function cleanPrintProfile(value: unknown): PrintProfileChoice | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const p = value as PrintProfileChoice;
  const material = PROFILE_MATERIALS.includes(p.material) ? p.material : 'PLA';
  const process = PROCESS_QUALITIES.includes(p.process) ? p.process : 'standard';
  return material === 'PLA' && process === 'standard' ? undefined : { material, process };
}

/** The built-in process on non-Bambu machines, or real compatible Bambu system settings. */
export function processParameters(s: ProfileSetup, standard: ProcessParameters): ProcessParameters {
  const p = profileOf(s);
  const cat = profileCatalog(s);
  const material = cat?.materials[p.material];
  if (cat) return { ...cat.processes[p.process], minLayerTime: material?.minLayerTime ?? 4 };
  // Before the catalog arrives and on generic machines, the original default stays the same.
  if (p.material === 'PLA' && p.process === 'standard' && (!s.nozzle || s.nozzle === 0.4)) return standard;
  const nozzle = s.nozzle ?? 0.4;
  const layerHeight = Math.round(nozzle * ({ fine: 0.3, standard: 0.5, draft: 0.7 }[p.process]) * 100) / 100;
  const scale = nozzle / 0.4;
  return { ...standard, layerHeight,
    width: Object.fromEntries(Object.entries(standard.width).map(([k, v]) => [k, v * scale])) as ProcessParameters['width'],
    topLayers: Math.max(3, Math.ceil(1 / layerHeight)), bottomLayers: Math.max(2, Math.ceil(0.6 / layerHeight)),
    minLayerTime: p.material === 'TPU' ? 8 : 4 };
}
export function profileFlow(s: ProfileSetup): number | undefined {
  const m = profileOf(s).material;
  const preset = profileCatalog(s)?.materials[m];
  if (preset) return preset.flow;
  if (m === 'PLA' && (!s.nozzle || s.nozzle === 0.4)) return undefined;
  return { PLA: 21, 'PLA Matte': 18, 'PLA Silk': 8, PETG: 12, ABS: 15, ASA: 12, TPU: 3.2 }[m];
}

export function calibrationKey(s: ProfileSetup): string {
  return `${s.instanceId ?? 'primary'}|${s.printerId ?? 'custom'}|${s.nozzle ?? 0.4}|${profileOf(s).material}`;
}
type CalibrationSetup = Pick<PrintSetup, 'printerId' | 'nozzle' | 'profile' | 'printers' | 'calibrations' | 'instanceId'>;
function calibrationPrinter(setup: CalibrationSetup, index: number): ProfileSetup {
  const extra = index > 0 ? setup.printers?.[index - 1] : undefined;
  return extra ? { ...extra, instanceId: extra.instanceId ?? `legacy-${index}` } : setup;
}
export function calibrationClearance(setup: CalibrationSetup, index = 0): number {
  const printer = calibrationPrinter(setup, index);
  const legacy = `${printer.printerId}|${printer.nozzle ?? 0.4}|${profileOf(printer).material}`;
  return setup.calibrations?.[calibrationKey(printer)]?.clearance ?? setup.calibrations?.[legacy]?.clearance ?? 0;
}
/** Older shared model records seed each existing instance once; later feedback is independent. */
export function migrateCalibrations(setup: CalibrationSetup): FitCalibrations | undefined {
  if (!setup.calibrations) return undefined;
  const out = { ...setup.calibrations };
  for (const [key, value] of Object.entries(setup.calibrations)) {
    if (key.split('|').length !== 3) continue;
    const model = key.split('|')[0];
    const primaryKey = `${setup.instanceId ?? 'primary'}|${key}`;
    out[primaryKey] ??= { ...value };
    setup.printers?.forEach((p, i) => { if (p.printerId === model) out[`${p.instanceId ?? `legacy-${i + 1}`}|${key}`] ??= { ...value }; });
    delete out[key];
  }
  return out;
}
export function fitFeedback(setup: PrintSetup, index: number, result: FitCalibration['result'], now = Date.now()): FitCalibrations {
  const printer = calibrationPrinter(setup, index);
  const old = calibrationClearance(setup, index);
  const clearance = Math.round(Math.max(-0.2, Math.min(0.2, old + (result === 'tight' ? 0.05 : result === 'loose' ? -0.05 : 0))) * 100) / 100;
  return { ...migrateCalibrations(setup), [calibrationKey(printer)]: { clearance, result, updatedAt: now } };
}
export function cleanCalibrations(value: unknown): FitCalibrations | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const out: FitCalibrations = {};
  for (const [key, entry] of Object.entries(value).slice(0, 200)) {
    const v = entry as FitCalibration;
    if (key.length > 240 || !v || !Number.isFinite(v.clearance) || !['tight', 'fits', 'loose'].includes(v.result)) continue;
    out[key] = { clearance: Math.round(Math.max(-0.2, Math.min(0.2, v.clearance)) * 100) / 100, result: v.result, updatedAt: Number.isFinite(v.updatedAt) ? v.updatedAt : 0 };
  }
  return Object.keys(out).length ? out : undefined;
}
