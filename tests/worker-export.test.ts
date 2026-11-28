import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { unzipSync, strFromU8 } from 'fflate';
import { start } from '../src/worker/meshes';
import { DEFAULT_BASEPLATE } from '../src/lib/geometry/baseplate';
import { DEFAULT_DRAWER } from '../src/lib/layout/drawer';
import { DEFAULT_PROJECT, planJob, type PrintJob } from '../src/lib/project';
import { DEFAULT_SETUP } from '../src/lib/layout/plan';
import type { WorkerRequest, WorkerResponse } from '../src/worker/protocol';

let handle: ReturnType<typeof start>;
let response: WorkerResponse | undefined;
let completed = 0;
const lastResponse = (): WorkerResponse | undefined => response;

beforeAll(async () => {
  const font = await readFile(new URL('../public/fonts/RobotoCondensed-Bold.ttf', import.meta.url));
  vi.stubGlobal('fetch', async () => new Response(new Uint8Array(font)));
  vi.stubGlobal('self', { postMessage(message: WorkerResponse) {
    if (message.type === 'progress') completed = message.done;
    else response = message;
  } });
  const wasm = await readFile(new URL('../node_modules/manifold-3d/manifold.wasm', import.meta.url));
  handle = start(WebAssembly.compile(new Uint8Array(wasm)));
});
afterAll(() => vi.unstubAllGlobals());

/** Distinct real meshes exceed the worker's 300-entry preview cache. */
function largeJob(count: number): PrintJob {
  const original = planJob({ ...DEFAULT_PROJECT, drawer: { ...DEFAULT_DRAWER, mode: 'grid', gridX: 1, gridY: 1 } });
  const meshes: PrintJob['meshes'] = {};
  const parts: PrintJob['parts'] = {};
  const placements: PrintJob['plates'][number]['placements'] = [];
  for (let i = 0; i < count; i++) {
    const key = `key:${i}`;
    meshes[key] = { kind: 'key', key, opts: DEFAULT_BASEPLATE };
    parts[key] = { key, name: `Connector ${i}`, kind: 'key', meshKey: key, w: 10, d: 10, h: 4 };
    placements.push({ key, x: 0, y: 0, w: 10, d: 10, rotated: false });
  }
  return { ...original, parts, meshes, plates: [{ name: 'Large job', group: 'baseplate', placements }] };
}

describe('worker exports larger than the preview cache', () => {
  for (const type of ['export-stl-plate', 'export-plate', 'export-bambu'] as const) {
    it(`${type} retains every mesh until the finished file is written`, async () => {
      const count = 301;
      const job = largeJob(count);
      const request: WorkerRequest = type === 'export-bambu'
        ? { id: 1, type, job, setup: DEFAULT_SETUP }
        : { id: 1, type, job, plate: 0 };
      response = undefined;
      completed = 0;
      await handle(request);
      const result = lastResponse();
      expect(completed).toBe(count);
      expect(result?.type, result?.type === 'error' ? result.message : undefined).toBe('bytes');
      if (result?.type !== 'bytes') throw new Error('Missing finished export');
      if (type === 'export-stl-plate') {
        const triangles = new DataView(result.bytes.buffer, result.bytes.byteOffset, result.bytes.byteLength).getUint32(80, true);
        expect(triangles).toBeGreaterThan(count);
        expect(triangles % count).toBe(0);
      } else {
        const files = unzipSync(result.bytes);
        if (type === 'export-plate') expect(strFromU8(files['3D/3dmodel.model']).match(/<mesh>/g)).toHaveLength(count);
        else expect(Object.keys(files).filter((name) => /^3D\/Objects\/object_\d+\.model$/.test(name))).toHaveLength(count);
      }
    });
  }
});
