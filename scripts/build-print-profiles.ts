/** Bake real compatible nozzle, process and material presets from installed Bambu Studio. */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { PRINTERS } from '../src/lib/printers';

const app = process.argv[2] ?? '/Applications/BambuStudio.app';
const root = join(app, 'Contents/Resources/profiles/BBL');
const index = new Map<string, Record<string, any>>();
for (const sub of ['machine', 'process', 'filament']) {
  const walk = (dir: string) => {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f.endsWith('.json')) {
        const d = JSON.parse(readFileSync(p, 'utf8'));
        if (d.name) index.set(`${sub}:${d.name}`, d);
      }
    }
  };
  walk(join(root, sub));
}
function flatten(sub: string, name: string): Record<string, any> {
  const d = index.get(`${sub}:${name}`);
  if (!d) throw new Error(`Missing ${sub}: ${name}`);
  const out = d.inherits ? flatten(sub, d.inherits) : {};
  for (const inc of d.include ?? []) Object.assign(out, flatten(sub, inc));
  Object.assign(out, d);
  delete out.inherits; delete out.include;
  return out;
}
function compatible(sub: string, machine: string) {
  return [...index.keys()].filter((k) => k.startsWith(`${sub}:`)).flatMap((k) => {
    const p = flatten(sub, k.slice(sub.length + 1));
    return p.instantiation !== 'false' && p.compatible_printers?.includes(machine) ? [p] : [];
  });
}
const num = (x: any, fallback: number) => { const n = Number(Array.isArray(x) ? x[0] : x); return Number.isFinite(n) && n >= 0 ? n : fallback; };
const text = (x: any) => Array.isArray(x) ? x[0] : x;
const omit = new Set(['type', 'name', 'from', 'setting_id', 'instantiation', 'description', 'compatible_printers', 'compatible_printers_condition', 'filament_id']);
const patch = (p: Record<string, any>) => Object.fromEntries(Object.entries(p).filter(([k]) => !omit.has(k)));
const outDir = resolve('public/bambu/profiles');
mkdirSync(outDir, { recursive: true });
mkdirSync(resolve('.cache'), { recursive: true });
const tmp = mkdtempSync(resolve('.cache/profiles-'));
// A tetrahedron is sufficient for a settings-only project export.
const stl = join(tmp, 'sample.stl');
writeFileSync(stl, 'solid sample\n' + [
  [[0,0,0],[0,10,0],[10,0,0]], [[0,0,0],[10,0,0],[0,0,10]],
  [[0,0,0],[0,0,10],[0,10,0]], [[10,0,0],[0,10,0],[0,0,10]],
].map((tri) => `facet normal 1 1 1\nouter loop\n${tri.map((v) => `vertex ${v.join(' ')}`).join('\n')}\nendloop\nendfacet`).join('\n') + '\nendsolid sample');
const catalog: Record<string, any> = {};
for (const printer of PRINTERS.filter((p) => p.bambu)) for (const nozzle of [0.2, 0.4, 0.6, 0.8]) {
  const machine = printer.bambu!.printerPreset.replace('0.4 nozzle', `${nozzle} nozzle`);
  if (!index.has(`machine:${machine}`)) continue;
  const processes = compatible('process', machine).filter((p) => /^0\./.test(p.name));
  const target = nozzle / 2;
  const choose = (height: number, prefer: RegExp) => processes.slice().sort((a, b) =>
    Math.abs(num(a.layer_height, 99) - height) - Math.abs(num(b.layer_height, 99) - height) || Number(prefer.test(b.name)) - Number(prefer.test(a.name)) || a.name.localeCompare(b.name))[0];
  const selected = { standard: choose(target, /Standard/), fine: choose(nozzle * 0.3, /Fine|High Quality/), draft: choose(nozzle * 0.7, /Draft/) };
  if (!selected.standard) continue;
  const filaments = compatible('filament', machine);
  const materials: Record<string, any> = {};
  for (const material of ['PLA', 'PLA Matte', 'PLA Silk', 'PETG', 'ABS', 'ASA', 'TPU']) {
    const prefixes = material === 'PLA' ? ['Bambu PLA Basic @', 'Generic PLA @'] : [`Generic ${material} @`, `Generic ${material} 95A @`, `Bambu ${material} Basic @`, `Bambu ${material} @`, `Bambu ${material}+ @`];
    const f = prefixes.flatMap((prefix) => filaments.filter((f) => f.name.startsWith(prefix)))[0];
    if (f) materials[material] = { name: f.name, settings: patch(f), flow: num(f.filament_max_volumetric_speed, 15), minLayerTime: num(f.slow_down_layer_time, 4) };
  }
  if (!materials.PLA) continue;
  const dir = join(tmp, `${printer.id}-${nozzle}`); mkdirSync(dir);
  for (const [kind, data] of Object.entries({ machine: flatten('machine', machine), process: selected.standard, filament: { ...materials.PLA.settings, name: materials.PLA.name, type: 'filament' } })) {
    writeFileSync(join(dir, `${kind}.json`), JSON.stringify({ ...data, from: 'system', instantiation: 'true' }));
  }
  try {
    const baked = join(outDir, `${printer.id}-${nozzle}.json`);
    let base: Record<string, any>;
    if (process.env.REUSE_BAKED === '1' && existsSync(baked)) base = JSON.parse(readFileSync(baked, 'utf8')).base;
    else {
      execFileSync(join(app, 'Contents/MacOS/BambuStudio'), ['--load-settings', `${join(dir, 'machine.json')};${join(dir, 'process.json')}`, '--load-filaments', join(dir, 'filament.json'), '--outputdir', dir, '--export-3mf', 'template.3mf', stl], { stdio: 'pipe', cwd: dir });
      const zip = unzipSync(readFileSync(join(dir, 'template.3mf')));
      base = JSON.parse(strFromU8(zip['Metadata/project_settings.config']));
    }
    base.curr_bed_type = 'Textured PEI Plate';
    const procs: Record<string, any> = {};
    for (const [id, p] of Object.entries(selected)) {
      procs[id] = { name: p.name, settings: patch(p), layerHeight: num(p.layer_height, target), wallLoops: num(p.wall_loops, 2), topLayers: num(p.top_shell_layers, 5), bottomLayers: num(p.bottom_shell_layers, 3), infill: num(String(text(p.sparse_infill_density) ?? '15%').replace('%', ''), 15) / 100,
        width: Object.fromEntries(Object.entries({ outer:'outer_wall_line_width', inner:'inner_wall_line_width', sparse:'sparse_infill_line_width', solid:'internal_solid_infill_line_width', top:'top_surface_line_width', first:'initial_layer_line_width', bridge:'line_width' }).map(([k, key]) => [k, num(p[key], nozzle * 1.05)])),
        speed: Object.fromEntries(Object.entries({ outer:'outer_wall_speed', inner:'inner_wall_speed', sparse:'sparse_infill_speed', solid:'internal_solid_infill_speed', top:'top_surface_speed', bridge:'bridge_speed', first:'initial_layer_speed', firstInfill:'initial_layer_infill_speed', travel:'travel_speed' }).map(([k, key]) => [k, num(p[key], 100)])),
        accel: Object.fromEntries(Object.entries({ default:'default_acceleration', outer:'outer_wall_acceleration', top:'top_surface_acceleration', first:'initial_layer_acceleration', travel:'travel_acceleration' }).map(([k, key]) => [k, num(p[key], 1000)])),
      };
    }
    writeFileSync(join(outDir, `${printer.id}-${nozzle}.json`), JSON.stringify({ machine, base, processes: procs, materials }));
    catalog[`${printer.id}-${nozzle}`] = { machine, processes: Object.fromEntries(Object.entries(procs).map(([k, {settings: _s, ...v}]) => [k, v])), materials: Object.fromEntries(Object.entries(materials).map(([k, {settings: _s, ...v}]) => [k, v])) };
    console.log(`✓ ${printer.id} ${nozzle}: ${Object.keys(materials).join(', ')}`);
  } catch (error) { console.warn(`Skipped ${machine}: ${String((error as any).stdout ?? error).slice(-400)}`); }
}
writeFileSync(resolve('src/lib/bambuProfileCatalog.json'), JSON.stringify(catalog));
rmSync(tmp, { recursive: true, force: true });
