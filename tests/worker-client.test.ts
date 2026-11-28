import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeshSpec } from '../src/lib/project';
import type { WorkerRequest, WorkerResponse } from '../src/worker/protocol';

// The worker is the external boundary; requests, promise settlement and recovery use the real client.
class WorkerBoundary {
  static instances: WorkerBoundary[] = [];
  onmessage: ((event: { data: WorkerResponse }) => void) | null = null;
  onerror: ((event: { message: string; preventDefault(): void }) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  requests: WorkerRequest[] = [];
  terminated = false;
  constructor() { WorkerBoundary.instances.push(this); }
  postMessage(request: WorkerRequest) { this.requests.push(request); }
  terminate() { this.terminated = true; }
  reply(response: WorkerResponse) { this.onmessage?.({ data: response }); }
  crash() { this.onerror?.({ message: 'Worker ran out of memory', preventDefault() {} }); }
}

type Outcome = { status: 'pending' | 'resolved' | 'rejected'; error?: Error };
const observe = (promise: Promise<unknown>): Outcome => {
  const outcome: Outcome = { status: 'pending' };
  void promise.then(() => { outcome.status = 'resolved'; }, (error: Error) => { outcome.status = 'rejected'; outcome.error = error; });
  return outcome;
};
const spec: MeshSpec = { kind: 'imported', key: 'imported|worker-test', hash: 'worker-test', name: 'Imported part' };
const other: MeshSpec = { ...spec, key: 'imported|other', hash: 'worker-other', name: 'Other part' };
const worker = () => WorkerBoundary.instances.at(-1)!;
let geometry: (typeof import('../src/worker/client'))['geometry'];

beforeEach(async () => {
  vi.resetModules();
  WorkerBoundary.instances = [];
  vi.stubGlobal('Worker', WorkerBoundary);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 1; });
  vi.stubGlobal('requestIdleCallback', (callback: () => void) => { callback(); return 1; });
  ({ geometry } = await import('../src/worker/client'));
});
afterEach(() => vi.unstubAllGlobals());

describe('geometry worker failure', () => {
  it.each(['error', 'messageerror'] as const)('rejects every pending export on a fatal %s event', async (event) => {
    const first = observe(geometry.exportStlSingle(spec, 'First'));
    const second = observe(geometry.exportSingle(other, 'Second'));
    if (event === 'error') worker().crash();
    else worker().onmessageerror?.();
    await vi.waitFor(() => {
      expect(first.status).toBe('rejected');
      expect(second.status).toBe('rejected');
    }, { timeout: 200 });
    expect(first.error?.message).toMatch(/worker.*(stopped|failed|restart)/i);
    expect(second.error?.message).toMatch(/try.*export.*again/i);
    if (event === 'error') expect(first.error?.message).toContain('Worker ran out of memory');
    expect(worker().terminated).toBe(true);
  });

  it('unwinds preview, volume and slicing work, exposes the diagnostic and stays stopped during background updates', async () => {
    geometry.want([spec, other]);
    const volumes = observe(geometry.measure([spec]));
    const slices = observe(geometry.slice([other]));
    worker().crash();
    await vi.waitFor(() => {
      expect(volumes.status).toBe('rejected');
      expect(slices.status).toBe('rejected');
      expect(geometry.queueLength).toBe(0);
    }, { timeout: 200 });
    expect(geometry.error(other.key)).toMatch(/worker.*stopped/i);
    expect(geometry.volumeFailed(spec.key)).toBe(true);
    expect(geometry.printStatsFailed(other.key)).toBe(true);
    expect(geometry.firstViewIn).toBe(true);
    const sent = worker().requests.length;
    geometry.want([spec, other]);
    await geometry.measure([spec]).catch(() => undefined);
    await geometry.slice([other]).catch(() => undefined);
    await Promise.resolve();
    expect(WorkerBoundary.instances).toHaveLength(1);
    expect(worker().requests).toHaveLength(sent);
    expect(geometry.queueLength).toBe(0);
  });

  it('restarts only for an intentional export retry and resends imported meshes to the new worker', async () => {
    const { putImported } = await import('../src/lib/imported/registry');
    putImported('worker-test', { positions: new Float32Array([0, 0, 0]), indices: new Uint32Array() });
    const first = observe(geometry.exportStlSingle(spec, 'Imported part'));
    expect(worker().requests.map((r) => r.type)).toEqual(['put-mesh', 'export-stl-single']);
    worker().crash();
    await vi.waitFor(() => expect(first.status).toBe('rejected'), { timeout: 200 });
    const retry = geometry.exportStlSingle(spec, 'Imported part');
    expect(WorkerBoundary.instances).toHaveLength(2);
    expect(worker().requests.map((r) => r.type)).toEqual(['put-mesh', 'export-stl-single']);
    const request = worker().requests.at(-1)!;
    worker().reply({ id: request.id, type: 'bytes', bytes: new Uint8Array([1, 2, 3]) });
    expect(await retry).toEqual(new Uint8Array([1, 2, 3]));
    // A later fatal retry also stops; there is no automatic replacement loop.
    const again = observe(geometry.exportSingle(spec, 'Imported part'));
    worker().crash();
    await vi.waitFor(() => expect(again.status).toBe('rejected'), { timeout: 200 });
    geometry.want([other]);
    await Promise.resolve();
    expect(WorkerBoundary.instances).toHaveLength(2);
  });

  it('clears in-flight estimate flags so an explicit retry permits fresh measurements and slicing', async () => {
    const volume = observe(geometry.measure([spec]));
    const slice = observe(geometry.slice([other]));
    worker().crash();
    await vi.waitFor(() => {
      expect(volume.status).toBe('rejected');
      expect(slice.status).toBe('rejected');
    }, { timeout: 200 });
    const retry = geometry.exportSingle(spec, 'Imported part');
    worker().reply({ id: worker().requests.at(-1)!.id, type: 'bytes', bytes: new Uint8Array([1]) });
    await retry;
    expect(geometry.volumeFailed(spec.key)).toBe(false);
    expect(geometry.printStatsFailed(other.key)).toBe(false);
    const measuring = geometry.measure([spec]);
    worker().reply({ id: worker().requests.at(-1)!.id, type: 'volumes', volumes: { [spec.key]: 42 } });
    await measuring;
    const slicing = geometry.slice([other]);
    expect(worker().requests.at(-1)?.type).toBe('print-stats');
    worker().reply({ id: worker().requests.at(-1)!.id, type: 'print-stats', stats: {} });
    await slicing;
    expect(geometry.volume(spec.key)).toBe(42);
    expect(geometry.printStatsFailed(other.key)).toBe(true);
  });

  it('resumes the unfinished preview after a manual retry and ignores a late failure from the terminated worker', async () => {
    geometry.want([spec]);
    const failed = worker();
    const lateError = failed.onerror!;
    failed.crash();
    await vi.waitFor(() => expect(geometry.queueLength).toBe(0), { timeout: 200 });
    // Let the rejected preview unwind before the explicit export retries the worker.
    await Promise.resolve();
    const retry = geometry.exportSingle(spec, 'Imported part');
    lateError({ message: 'Late old-worker error', preventDefault() {} });
    expect(worker().terminated).toBe(false);
    worker().reply({ id: worker().requests.at(-1)!.id, type: 'bytes', bytes: new Uint8Array([1]) });
    await retry;
    expect(worker().requests.at(-1)?.type).toBe('mesh');
    worker().reply({ id: worker().requests.at(-1)!.id, type: 'mesh', mesh: { positions: new Float32Array([1, 2, 3]), indices: new Uint32Array() } });
    await vi.waitFor(() => expect(geometry.mesh(spec.key)?.positions).toEqual(new Float32Array([1, 2, 3])), { timeout: 200 });
    expect(geometry.error(spec.key)).toBeUndefined();
    expect(geometry.queueLength).toBe(0);
  });

  it('keeps ordinary geometry errors local to their request', async () => {
    const first = observe(geometry.exportSingle(spec, 'First'));
    const second = geometry.exportStlSingle(other, 'Second');
    worker().reply({ id: worker().requests[0].id, type: 'error', message: 'This part is not a closed solid' });
    worker().reply({ id: worker().requests[1].id, type: 'bytes', bytes: new Uint8Array([8]) });
    expect(await second).toEqual(new Uint8Array([8]));
    expect(first).toMatchObject({ status: 'rejected', error: expect.objectContaining({ message: 'This part is not a closed solid' }) });
    expect(worker().terminated).toBe(false);
    expect(WorkerBoundary.instances).toHaveLength(1);
  });
});
