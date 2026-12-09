import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { build, type Rolldown } from 'vite';

/**
 * Code splitting (components/lazy.tsx, README: Development): the first screen
 * downloads only what it shows. These build the app for real and check that
 * the other tabs, the dialogs, the editors and the exporters stay out of it.
 */

const root = resolve(__dirname, '..');
/**
 * The app's own JS on the first screen (the entry and what it imports, minus the React and three.js
 * chunks), bytes, as this test builds it (development JSX, so more than `npm run build` writes).
 * It was ~460 kB when the split was made (everything in one chunk was 1.5 MB), ~520 kB by the time
 * the native selects gave way to hand-drawn pick lists (components/select.tsx), ~529 kB after, and
 * ~533 kB with "Just bins" (the Drawer panel's choice and the not-printed grid in the 3D view), and
 * ~543 kB with the ammunition presets and their height check (the bin grid's check marks need them).
 * QR codes on bins added ~14 kB (559 kB with all of the above): planning where a code goes and how big, its print checks, the drawer
 * map's and settings search's share. Their encoder and geometry stay out: the encoder loads with the
 * panels that draw codes, the geometry only with the mesh builders. Vase-mode bins' planning (and,
 * like every container type, geometry) is on the first screen too: ~7 kB, 567 kB in all.
 * Multi-colour planning (colours.ts, colourPlan.ts, plates by colour) and the 3D view's filament
 * colours and bands are on it too, ~27 kB (594 kB in all); the Colours section, its palette,
 * presets, texts and checks load with the print tab.
 * Skådis boards' planning (the slot pattern, the split into tiles, joints, mounting points, the
 * assembly map and the drawer view) is too, being part of planning a print: ~20 kB (613 kB in
 * all). Their panel and its search index load with a board, their geometry with the mesh builders.
 * Wall attachments' planning (lib/wall: the mount standard, snapping to slots, each kind's options,
 * size and mounts) is on it too: ~12 kB with the first four kinds (625 kB in all), ~1.5 kB a kind
 * more. Their names and forms (lib/wall/ui.ts) load with the Attachments tab, their geometry
 * (lib/wall/build.ts) with the mesh builders. The kinds' own planning (lib/wall/kinds/all.ts)
 * loads with the first board (lib/wall/ready.ts), so new kinds don't add to the first screen: with
 * the boards' slot patterns, frame, zones and ways to hang, ~636 kB.
 * The boards' own planning loads with the first board too (lib/skadisBoards.ts), and the divider-wall
 * tools with the compartment editor: ~611 kB.
 * Zip bag dispensers brought it to ~659 kB, and pill containers (their planning, geometry and
 * fields, like every container type) add ~8 kB: ~667 kB.
 */
const FIRST_SCREEN_BUDGET = 675_000;
const VENDOR = ['react', 'three'];

let out: string;
let chunks: Rolldown.OutputChunk[];
let html: string;

beforeAll(async () => {
  out = mkdtempSync(join(tmpdir(), 'gridfit-bundle-'));
  const res = await build({ root, logLevel: 'silent', build: { outDir: out, emptyOutDir: true } });
  const output = (Array.isArray(res) ? res[0] : (res as Rolldown.RolldownOutput)).output;
  chunks = output.filter((c): c is Rolldown.OutputChunk => c.type === 'chunk');
  html = readFileSync(join(out, 'index.html'), 'utf8');
});
afterAll(() => rmSync(out, { recursive: true, force: true }));

/** The entry chunk and every chunk it imports statically. */
function firstScreen() {
  const byFile = new Map(chunks.map((c) => [c.fileName, c]));
  const seen = new Set<string>();
  const walk = (f: string) => {
    if (seen.has(f)) return;
    seen.add(f);
    for (const d of byFile.get(f)!.imports) walk(d);
  };
  for (const c of chunks) if (c.isEntry) walk(c.fileName);
  return [...seen].map((f) => byFile.get(f)!);
}

const rel = (id: string) => id.replace(/\\/g, '/').replace(`${root.replace(/\\/g, '/')}/`, '');

describe('bundle', () => {
  it('keeps the first screen under its budget', () => {
    const bytes = firstScreen()
      .filter((c) => !VENDOR.includes(c.name))
      .reduce((t, c) => t + c.code.length, 0);
    expect(bytes).toBeLessThan(FIRST_SCREEN_BUDGET);
  });

  it('loads the other tabs, the editors, the dialogs and the writers on first use', () => {
    const initial = new Set(firstScreen().flatMap((c) => c.moduleIds.map(rel)));
    const later = [
      'src/components/BinPanel.tsx',
      'src/components/PrintPanel.tsx',
      'src/components/BinInteriorEditor.tsx',
      'src/components/CutoutEditor.tsx',
      'src/components/TraceDialog.tsx',
      'src/components/FillFromListDialog.tsx',
      'src/components/DrawerMapDialog.tsx',
      'src/components/InventoryList.tsx',
      'src/components/LabelIconPicker.tsx',
      'src/components/MyBinsSection.tsx',
      'src/components/MyBinsDrop.tsx',
      'src/state/myBins.ts',
      'src/lib/myBins.ts',
      'src/lib/trace/pipeline.ts',
      'src/lib/trace/svg.ts',
      'src/lib/trace/dxf.ts',
      'src/lib/autofill/index.ts',
      'src/lib/bom.ts',
      'src/lib/export/step.ts',
      // Multi-colour: the Colours section, its presets and texts, the checks, the bin/plate colour fields.
      'src/components/ColourSection.tsx',
      'src/components/ColourFields.tsx',
      'src/lib/colourPresets.ts',
      'src/lib/colourText.ts',
      'src/lib/colourChecks.ts',
      // Bins from elsewhere: the import dialog, the file readers, the mesh store, the share-link codec.
      'src/components/ExternalBinDialog.tsx',
      'src/lib/imported/parse.ts',
      'src/lib/imported/meshStore.ts',
      'src/lib/share.ts',
      'src/lib/qrEncode.ts',
      'src/components/QrFields.tsx',
      // Skådis boards: their panel and its search index; the Attachments tab and its forms.
      'src/components/SkadisPanel.tsx',
      'src/components/skadisIndex.ts',
      'src/components/WallPanel.tsx',
      'src/components/WallEditor.tsx',
      'src/lib/wall/ui.ts',
      'src/lib/wall/kinds/all.ts',
      'src/state/wall.ts',
      // Skådis boards' planning and the attachments' (the slots, the mount standard): with the first board (lib/skadisBoards.ts).
      'src/lib/skadisBoardPlan.ts',
      'src/lib/geometry/skadis.ts',
      'src/lib/geometry/skadisTiles.ts',
      'src/lib/wall/plan.ts',
      'src/lib/wall/mount.ts',
      // The divider-wall tools (the drawer grid's paste-layout shortcut has its clipboard on its own: layoutClip.ts).
      'src/components/WallTools.tsx',
      // My attachments and its share links; the wall's photo; boards' print keys; attachments that hold a bin.
      'src/components/MyAttachments.tsx',
      'src/components/SharedAttachments.tsx',
      'src/components/openShareLink.ts',
      'src/lib/myAttachments.ts',
      'src/state/myAttachments.ts',
      'src/components/WallPhoto.tsx',
      'src/lib/wallPlanner/photo.ts',
      'src/lib/wallPlanner/photoStore.ts',
      'src/state/wallPhoto.ts',
      'src/lib/printedBoards.ts',
      'src/lib/wall/follow.ts',
      'src/state/follow.ts',
      'src/components/WallHolds.tsx',
      // Build your own: its profile model and planning (with the kinds), its editor (on first use).
      'src/lib/wall/custom/profile.ts',
      'src/lib/wall/kinds/custom.ts',
      'src/components/ProfileEditor.tsx',
    ];
    expect(later.filter((m) => initial.has(m))).toEqual([]);
    // Each is in some chunk (a renamed file would make this test pass for nothing).
    const all = new Set(chunks.flatMap((c) => c.moduleIds.map(rel)));
    expect(later.filter((m) => !all.has(m))).toEqual([]);
  });

  it('puts React and three.js in chunks of their own, and preloads the saved tab’s panel', () => {
    const own = (name: string) => chunks.find((c) => c.name === name);
    expect(own('react')?.moduleIds.every((id) => /node_modules[\\/](react|react-dom|scheduler|zustand)[\\/]/.test(id))).toBe(true);
    expect(own('three')?.moduleIds.every((id) => /node_modules[\\/]three[\\/]/.test(id))).toBe(true);
    // The 3D view is on the first screen: three.js loads beside the entry.
    expect(html).toContain(`<link rel="modulepreload" crossorigin href="/${own('three')!.fileName}">`);
    // A returning visitor's saved tab (Bins here) preloads its panel.
    const binPanel = chunks.find((c) => c.facadeModuleId && rel(c.facadeModuleId) === 'src/components/BinPanel.tsx')!;
    expect(html).toMatch(new RegExp(`"bins":\\[\\["[^\\]]*/${binPanel.fileName.replace(/[.$]/g, '\\$&')}"`));
  });

  it('starts the geometry worker small and loads the file writers on the first export', () => {
    const assets = readdirSync(join(out, 'assets'));
    const read = (re: RegExp) => readFileSync(join(out, 'assets', assets.find((f) => re.test(f))!), 'utf8');
    // The entry only starts the WASM download and loads the mesh code beside it.
    expect(read(/^geometry\.worker-.*\.js$/).length).toBeLessThan(2_000);
    const meshes = read(/^meshes-.*\.js$/);
    const writers = read(/^writers-.*\.js$/);
    expect(meshes).not.toContain('ISO-10303-21');
    expect(writers).toContain('ISO-10303-21');
  });
});
