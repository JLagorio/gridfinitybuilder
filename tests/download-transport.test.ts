import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { publishDownload } from '../src/lib/downloadTransport';
import { DOWNLOAD_CACHE, DOWNLOAD_PATH, downloadHeaders } from '../src/lib/downloads';

const origin = 'https://gridfit.test';
const filename = 'Skådis board #1.3mf';
const bytes = new Uint8Array([0x50, 0x4b, 0, 255, 7]);
const blob = () => new Blob([bytes], { type: 'model/3mf' });
type RequestRecord = { url: string; method: string; options: RequestInit };
let requests: RequestRecord[];
let cached: Map<string, Response>;
let opened: string[];

function network(answer: (request: RequestRecord) => Response | Promise<Response>) {
  vi.stubGlobal('fetch', async (url: string, options: RequestInit = {}) => {
    const request = { url, method: options.method ?? 'GET', options };
    requests.push(request);
    return answer(request);
  });
}

/** The worker boundary responds through a real MessageChannel, as the browser worker does. */
function installWorker(reply: boolean | null = true) {
  const messages: unknown[] = [];
  const controller = {
    postMessage(message: unknown, ports: MessagePort[]) {
      messages.push(message);
      if (reply !== null) ports[0].postMessage({ downloads: reply });
    },
  };
  const sw = Object.assign(new EventTarget(), { ready: Promise.resolve({}), controller: controller as typeof controller | null });
  vi.stubGlobal('navigator', { serviceWorker: sw });
  return { sw, controller, messages };
}

beforeEach(() => {
  requests = [];
  cached = new Map();
  opened = [];
  vi.stubGlobal('window', { location: { href: `${origin}/app/editor` } });
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('caches', {
    async open(name: string) {
      opened.push(name);
      return {
        async put(url: string, response: Response) { cached.set(url, response); },
        async delete(url: string) { return cached.delete(url); },
      };
    },
  });
  network(() => new Response(null, { status: 404 }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const capability = () => new Response(null, { headers: { 'X-Gridfit-Download-Service': '1' } });

describe('named download transport', () => {
  it('waits for an advertised capability before uploading raw bytes and returns a filename URL', async () => {
    let advertise!: (response: Response) => void;
    network(async ({ method }) => {
      if (method === 'HEAD') return new Promise<Response>((resolve) => { advertise = resolve; });
      return new Response(null, { status: 204 });
    });
    const publishing = publishDownload(blob(), filename);
    expect(requests.map((r) => r.method)).toEqual(['HEAD']);
    expect(requests[0]).toMatchObject({ url: `${origin}/${DOWNLOAD_PATH}`, options: { cache: 'no-store' } });
    expect(cached.size).toBe(0);
    advertise(capability());
    const link = await publishing;
    expect(requests.map((r) => r.method)).toEqual(['HEAD', 'PUT']);
    const address = new URL(link.url);
    expect(address.origin).toBe(origin);
    expect(address.pathname).toMatch(new RegExp(`^/${DOWNLOAD_PATH}[a-f\\d-]+/${encodeURIComponent(filename)}$`));
    expect(address.searchParams.get('transport')).toBe('http');
    const upload = requests[1];
    expect(upload.url).toBe(link.url);
    expect(upload.options.headers).toEqual({ 'Content-Type': 'model/3mf' });
    expect(upload.options.body).toBeInstanceOf(Blob);
    expect(new Uint8Array(await (upload.options.body as Blob).arrayBuffer())).toEqual(bytes);
    expect(opened).toEqual([]);
    await link.release();
    expect(requests.map((r) => [r.method, r.url])).toEqual([
      ['HEAD', `${origin}/${DOWNLOAD_PATH}`], ['PUT', link.url], ['DELETE', link.url],
    ]);
  });

  it.each([
    ['an ordinary static response', () => new Response(null)],
    ['an unsuccessful capability response', () => new Response(null, { status: 503, headers: { 'X-Gridfit-Download-Service': '1' } })],
    ['an unrecognized capability version', () => new Response(null, { headers: { 'X-Gridfit-Download-Service': '2' } })],
  ])('keeps bytes in CacheStorage after %s without uploading to that host', async (_label, response) => {
    network(response);
    const worker = installWorker();
    const link = await publishDownload(blob(), filename);
    expect(requests.map((r) => r.method)).toEqual(['HEAD']);
    expect(worker.messages).toEqual([{ type: 'download-support' }]);
    expect(opened).toEqual([DOWNLOAD_CACHE]);
    const stored = cached.get(link.url)!;
    expect(stored).toBeInstanceOf(Response);
    expect(new Uint8Array(await stored.clone().arrayBuffer())).toEqual(bytes);
    for (const [name, value] of Object.entries(downloadHeaders(filename, 'model/3mf', bytes.length))) {
      expect(stored.headers.get(name)).toBe(value);
    }
    expect(Number(stored.headers.get('X-Gridfit-Download-Created'))).toBeGreaterThan(0);
    expect(new URL(link.url).pathname.split('/').at(-1)).toBe(encodeURIComponent(filename));
    await link.release();
    expect(cached.has(link.url)).toBe(false);
    expect(requests.map((r) => r.method)).toEqual(['HEAD']);
  });

  it('can prepare an offline named file when the worker confirms local download support', async () => {
    network(() => { throw new TypeError('Offline'); });
    installWorker();
    const link = await publishDownload(blob(), filename);
    expect(new Uint8Array(await cached.get(link.url)!.arrayBuffer())).toEqual(bytes);
    expect(requests.map((r) => r.method)).toEqual(['HEAD']);
    await link.release();
  });

  it('waits for the worker to control this page before publishing a usable cached URL', async () => {
    const { sw, controller } = installWorker();
    sw.controller = null;
    const watching = vi.spyOn(sw, 'addEventListener');
    const unwatching = vi.spyOn(sw, 'removeEventListener');
    const publishing = publishDownload(blob(), filename);
    await vi.waitFor(() => expect(watching).toHaveBeenCalledWith('controllerchange', expect.any(Function)));
    expect(cached.size).toBe(0);
    sw.controller = controller;
    sw.dispatchEvent(new Event('controllerchange'));
    const link = await publishing;
    expect(cached.has(link.url)).toBe(true);
    expect(unwatching).toHaveBeenCalledWith('controllerchange', expect.any(Function));
    await link.release();
  });

  it.each([false, null])('rejects an old worker replying %s without exposing or caching a fake URL', async (reply) => {
    if (reply === null) vi.useFakeTimers();
    installWorker(reply);
    const outcome = publishDownload(blob(), filename).then(
      () => ({ failed: false, message: '' }),
      (error: Error) => ({ failed: true, message: error.message }),
    );
    if (reply === null) await vi.advanceTimersByTimeAsync(2100);
    expect(await outcome).toMatchObject({ failed: true, message: expect.stringContaining('named download is not available') });
    expect(cached.size).toBe(0);
    expect(opened).toEqual([]);
    expect(requests.map((r) => r.method)).toEqual(['HEAD']);
  });

  it('fails cleanly when neither the endpoint nor a worker is available', async () => {
    await expect(publishDownload(blob(), filename)).rejects.toThrow('named download is not available');
    expect(cached.size).toBe(0);
    expect(opened).toEqual([]);
    expect(requests.map((r) => r.method)).toEqual(['HEAD']);
  });

  it.each([
    ['server refusal', () => new Response('Disk full', { status: 507 }), '507'],
    ['connection failure', () => { throw new TypeError('Upload disconnected'); }, 'Upload disconnected'],
  ])('surfaces %s after upload capability without a blob or cache fallback', async (_label, upload, message) => {
    installWorker();
    network(({ method }) => method === 'HEAD' ? capability() : upload());
    const objectUrl = vi.spyOn(URL, 'createObjectURL');
    try {
      await expect(publishDownload(blob(), filename)).rejects.toThrow(message);
      expect(requests.map((r) => r.method)).toEqual(['HEAD', 'PUT']);
      expect(cached.size).toBe(0);
      expect(opened).toEqual([]);
      expect(objectUrl).not.toHaveBeenCalled();
    } finally { objectUrl.mockRestore(); }
  });

  it('allows releasing a served download even when cleanup cannot reach the server', async () => {
    network(({ method }) => {
      if (method === 'HEAD') return capability();
      if (method === 'DELETE') throw new TypeError('Offline');
      return new Response(null, { status: 204 });
    });
    const link = await publishDownload(blob(), filename);
    await expect(link.release()).resolves.toBeUndefined();
    expect(requests.at(-1)).toMatchObject({ method: 'DELETE', url: link.url });
  });
});
