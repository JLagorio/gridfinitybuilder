import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { DOWNLOAD_PATH, downloadHeaders, sanitizeDownloadName } from '../src/lib/downloads.ts';

interface DownloadOptions {
  base?: string;
  ttlMs?: number;
  maxFileBytes?: number;
  maxTotalBytes?: number;
  maxFiles?: number;
}
type Next = () => void;
type HeldFile = { bytes: Buffer; filename: string; type: string; expires: number };
class DownloadError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

/** Browser writes must originate from this app. Do not turn the local dev server into a cross-site upload target. */
function sameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin || !req.headers.host) return false;
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return false;
  try {
    const source = new URL(origin);
    if (source.origin !== origin || !['http:', 'https:'].includes(source.protocol)) return false;
    const protocol = 'encrypted' in req.socket && req.socket.encrypted ? 'https:' : 'http:';
    const target = new URL(`${protocol}//${req.headers.host}`);
    // Sec-Fetch-Site is browser-controlled and also proves same-origin behind a TLS-terminating proxy.
    return source.origin === target.origin || (site === 'same-origin' && source.host === target.host);
  } catch { return false; }
}

/** Temporary raw HTTP downloads for Vite dev and preview, held in memory rather than written to disk. */
export function createDownloadService(options: DownloadOptions = {}) {
  const prefix = new URL(options.base ?? '/', 'http://gridfit.invalid/').pathname.replace(/\/?$/, '/') + DOWNLOAD_PATH;
  const ttl = options.ttlMs ?? 30 * 60_000;
  const maxFile = options.maxFileBytes ?? 256 * 1024 * 1024;
  const maxTotal = options.maxTotalBytes ?? 512 * 1024 * 1024;
  const maxFiles = options.maxFiles ?? 8;
  const files = new Map<string, HeldFile>();
  let heldBytes = 0;
  let pendingBytes = 0;
  const remove = (key: string) => {
    const file = files.get(key);
    if (file) heldBytes -= file.bytes.length;
    files.delete(key);
  };
  const expire = () => {
    const now = Date.now();
    for (const [key, file] of files) if (file.expires <= now) remove(key);
  };
  const timer = setInterval(expire, Math.min(ttl, 60_000));
  timer.unref();

  /** Reserve incoming bytes too, so simultaneous uploads cannot bypass the total memory bound. */
  const readBody = (req: IncomingMessage): Promise<Buffer> => new Promise((resolve, reject) => {
    let chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    const release = () => { pendingBytes -= size; size = 0; chunks = []; };
    const cleanup = () => { req.off('data', data); req.off('end', end); req.off('aborted', aborted); };
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      release();
      reject(error);
    };
    const data = (chunk: Buffer) => {
      if (settled) return;
      if (size + chunk.length > maxFile || heldBytes + pendingBytes + chunk.length > maxTotal) {
        fail(new DownloadError(413, 'The export exceeds the temporary download memory limit.'));
        req.resume();
        return;
      }
      chunks.push(chunk);
      size += chunk.length;
      pendingBytes += chunk.length;
    };
    const end = () => {
      cleanup();
      if (settled) return;
      settled = true;
      const bytes = Buffer.concat(chunks, size);
      release();
      resolve(bytes);
    };
    const aborted = () => { cleanup(); fail(new DownloadError(400, 'The export upload was interrupted.')); };
    req.on('data', data);
    req.once('end', end);
    req.once('aborted', aborted);
    // Keep a listener even after abort: Node can emit both aborted and error for the same disconnect.
    req.on('error', () => { cleanup(); fail(new DownloadError(400, 'The export upload failed.')); });
  });

  const respond = (res: ServerResponse, status: number, text = '') => {
    if (res.destroyed || res.writableEnded) return;
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(text);
  };

  const handle = async (req: IncomingMessage, res: ServerResponse, next: Next) => {
    const pathname = new URL(req.url ?? '/', 'http://gridfit.invalid/').pathname;
    if (!pathname.startsWith(prefix)) return next();
    expire();
    if (pathname === prefix && req.method === 'HEAD') {
      res.writeHead(204, { 'X-Gridfit-Download-Service': '1', 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    const match = /^([a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12})\/([^/]+)$/i.exec(pathname.slice(prefix.length));
    if (!match) return respond(res, 400, 'Invalid download address.');
    let filename: string;
    try { filename = decodeURIComponent(match[2]); }
    catch { return respond(res, 400, 'Invalid download filename.'); }
    if (sanitizeDownloadName(filename) !== filename) return respond(res, 400, 'Invalid download filename.');
    const key = `${match[1]}/${filename}`;
    if (req.method === 'PUT' || req.method === 'DELETE') {
      if (!sameOrigin(req)) { req.resume(); return respond(res, 403, 'Only same-origin download requests are allowed.'); }
      if (req.method === 'DELETE') { remove(key); return respond(res, 204); }
      const declared = Number(req.headers['content-length']);
      if (declared > maxFile || declared + heldBytes + pendingBytes > maxTotal) {
        req.resume();
        return respond(res, 413, 'The export exceeds the temporary download memory limit.');
      }
      const bytes = await readBody(req);
      if (heldBytes + pendingBytes + bytes.length > maxTotal) return respond(res, 413, 'The export exceeds the temporary download memory limit.');
      remove(key);
      while (files.size >= maxFiles) remove(files.keys().next().value!);
      files.set(key, { bytes, filename, type: req.headers['content-type'] ?? 'application/octet-stream', expires: Date.now() + ttl });
      heldBytes += bytes.length;
      return respond(res, 201);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return respond(res, 405, 'Use GET, HEAD, PUT or DELETE.');
    const file = files.get(key);
    if (!file) return respond(res, 404, 'This export expired. Prepare the file again.');
    res.writeHead(200, downloadHeaders(file.filename, file.type, file.bytes.length));
    res.end(req.method === 'HEAD' ? undefined : file.bytes);
  };

  return {
    middleware: (req: IncomingMessage, res: ServerResponse, next: Next) => {
      void handle(req, res, next).catch((error: unknown) => respond(res, error instanceof DownloadError ? error.status : 500, error instanceof DownloadError ? error.message : 'The download could not be prepared.'));
    },
    close: () => { clearInterval(timer); files.clear(); heldBytes = 0; },
  };
}

/** Real response headers in dev/preview; static production uses the offline download service. */
export function gridfitDownloads(): Plugin {
  let base = '/';
  const attach = (server: { middlewares: { use(handler: ReturnType<typeof createDownloadService>['middleware']): unknown }; httpServer: { once(event: 'close', callback: () => void): unknown } | null }) => {
    const service = createDownloadService({ base });
    server.middlewares.use(service.middleware);
    server.httpServer?.once('close', service.close);
  };
  return {
    name: 'gridfit-downloads',
    configResolved(config) { base = config.base; },
    configureServer: attach,
    configurePreviewServer: attach,
  };
}
