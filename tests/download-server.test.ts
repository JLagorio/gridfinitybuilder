import { createServer, request, type Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDownloadService } from '../scripts/downloads';
import { DOWNLOAD_CACHE, DOWNLOAD_PATH, downloadHeaders, sanitizeDownloadName } from '../src/lib/downloads';

let server: Server;
let service: ReturnType<typeof createDownloadService>;
let origin: string;
const id = '00000000-0000-4000-8000-000000000001';
const bytes = new Uint8Array([80, 75, 3, 4]);
const path = (filename = 'Skådis board.zip', token = id) => `${origin}/app/${DOWNLOAD_PATH}${token}/${encodeURIComponent(filename)}`;
const put = (url = path(), body: Uint8Array = bytes, extra: Record<string, string> = {}) => fetch(url, {
  method: 'PUT', body: body as BodyInit, headers: { Origin: origin, 'Content-Type': 'application/zip', ...extra },
});

beforeEach(async () => {
  service = createDownloadService({ base: '/app/', maxFileBytes: 8, maxTotalBytes: 12, maxFiles: 2, ttlMs: 60_000 });
  server = createServer((req, res) => service.middleware(req, res, () => { res.writeHead(404); res.end('Not found'); }));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing server address');
  origin = `http://127.0.0.1:${address.port}`;
});
afterEach(async () => {
  service.close();
  server.closeAllConnections();
  if (server.listening) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  vi.restoreAllMocks();
});

describe('named HTTP downloads', () => {
  it('advertises service capability before any file is uploaded', async () => {
    const response = await fetch(`${origin}/app/${DOWNLOAD_PATH}`, { method: 'HEAD' });
    expect(response.status).toBe(204);
    expect(response.headers.get('X-Gridfit-Download-Service')).toBe('1');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('serves exact bytes and a filename in HTTP headers without depending on an anchor download attribute', async () => {
    expect((await put()).status).toBe(201);
    const response = await fetch(path());
    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
    expect(response.headers.get('Content-Disposition')).toBe('attachment; filename="Sk_dis board.zip"; filename*=UTF-8\'\'Sk%C3%A5dis%20board.zip');
    expect(response.headers.get('Content-Type')).toBe('application/zip');
    expect(response.headers.get('Content-Length')).toBe('4');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    const head = await fetch(path(), { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.headers.get('Content-Disposition')).toBe(response.headers.get('Content-Disposition'));
    expect((await head.arrayBuffer()).byteLength).toBe(0);
  });

  it('rejects cross-origin and missing-origin writes before storing bytes', async () => {
    expect((await put(path(), bytes, { Origin: 'https://other.test' })).status).toBe(403);
    expect((await fetch(path(), { method: 'PUT', body: bytes })).status).toBe(403);
    expect((await put(path(), bytes, { 'Sec-Fetch-Site': 'cross-site' })).status).toBe(403);
    expect((await fetch(path())).status).toBe(404);
  });

  it('requires same-origin deletion and releases the prepared file', async () => {
    await put();
    expect((await fetch(path(), { method: 'DELETE', headers: { Origin: 'https://other.test' } })).status).toBe(403);
    expect((await fetch(path())).status).toBe(200);
    expect((await fetch(path(), { method: 'DELETE', headers: { Origin: origin } })).status).toBe(204);
    expect((await fetch(path())).status).toBe(404);
  });

  it('rejects unsafe filenames and unknown routes without falling through to the app page', async () => {
    expect((await put(path('../unsafe.zip'))).status).toBe(400);
    expect((await put(path('safe.zip', 'invalid-token'))).status).toBe(400);
    expect((await fetch(path())).status).toBe(404);
    expect((await fetch(`${origin}/${DOWNLOAD_PATH}`, { method: 'HEAD' })).status).toBe(404);
  });

  it('bounds individual upload and total retained bytes', async () => {
    expect((await put(path(), new Uint8Array(9))).status).toBe(413);
    expect((await put(path(), new Uint8Array(8))).status).toBe(201);
    expect((await put(path('second.zip', '00000000-0000-4000-8000-000000000002'), new Uint8Array(5))).status).toBe(413);
    expect((await fetch(path())).headers.get('Content-Length')).toBe('8');
  });

  it('expires stale files and bounds the number retained', async () => {
    await put();
    const second = path('second.zip', '00000000-0000-4000-8000-000000000002');
    const third = path('third.zip', '00000000-0000-4000-8000-000000000003');
    await put(second);
    await put(third);
    expect((await fetch(path())).status).toBe(404);
    expect((await fetch(second)).status).toBe(200);
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 60_001);
    expect((await fetch(third)).status).toBe(404);
  });

  it('does not retain a partial aborted upload or leak its memory allowance', async () => {
    await new Promise<void>((resolve) => {
      const req = request(path(), { method: 'PUT', headers: { Origin: origin, 'Content-Type': 'application/zip', 'Content-Length': '8' } });
      req.on('error', () => resolve());
      req.flushHeaders();
      req.write(new Uint8Array([1, 2]));
      setTimeout(() => req.destroy(), 10);
    });
    expect((await fetch(path())).status).toBe(404);
    expect((await put(path(), new Uint8Array(8))).status).toBe(201);
  });
});

describe('shared download naming and headers', () => {
  it('keeps extensions, safe names and Unicode headers independently of the Blob URL', () => {
    expect(DOWNLOAD_PATH).toBe('__gridfit_downloads/');
    expect(DOWNLOAD_CACHE).toBe('gridfit-downloads-v1');
    expect(sanitizeDownloadName('  Skådis / board:42?.3mf  ', 'model/3mf')).toBe('Skådis - board-42-.3mf');
    expect(sanitizeDownloadName('CON.stl', 'model/stl')).toBe('_CON.stl');
    expect(sanitizeDownloadName('plate', 'model/step')).toBe('plate.step');
    const filename = sanitizeDownloadName(`${'工具'.repeat(200)}.gridfit.json`, 'application/json');
    expect(new TextEncoder().encode(filename).length).toBeLessThanOrEqual(240);
    expect(filename.endsWith('.gridfit.json')).toBe(true);
    const headers = downloadHeaders('board.zip', 'application/zip', 4);
    expect(headers['Content-Disposition']).toBe('attachment; filename="board.zip"; filename*=UTF-8\'\'board.zip');
    expect(downloadHeaders('bad\r\nname.zip', 'bad\r\nheader', 4)['Content-Disposition']).not.toMatch(/[\r\n]/);
    expect(downloadHeaders('board.zip', 'bad\r\nheader', 4)['Content-Type']).toBe('application/octet-stream');
  });
});
