import { DOWNLOAD_CACHE, DOWNLOAD_PATH, downloadHeaders } from './downloads';

export interface DownloadLink {
  url: string;
  expiresAt?: number;
  release(): Promise<void>;
}

/** A real filename in both the URL and response survives browsers that ignore a.download. */
export async function publishDownload(blob: Blob, filename: string): Promise<DownloadLink> {
  const base = new URL(import.meta.env.BASE_URL, window.location.href);
  const service = new URL(DOWNLOAD_PATH, base);
  const url = new URL(`${crypto.randomUUID()}/${encodeURIComponent(filename)}`, service).href;
  // Only the local dev/preview server advertises this endpoint. Static hosting
  // keeps the bytes in the browser; never upload them to an unknown endpoint.
  const capability = await timedFetch(service.href, { method: 'HEAD', cache: 'no-store' }, 5000).catch(() => undefined);
  if (capability?.ok && capability.headers.get('X-Gridfit-Download-Service') === '1') {
    const endpoint = new URL(url);
    // A worker that takes control later must leave this server-held file on the network.
    endpoint.searchParams.set('transport', 'http');
    const response = await timedFetch(endpoint.href, { method: 'PUT', body: blob, headers: { 'Content-Type': blob.type }, cache: 'no-store' }, 60_000);
    if (!response.ok) throw new Error(`The download could not be prepared (${response.status}). Try again.`);
    return { url: endpoint.href, expiresAt: Date.now() + 25 * 60_000, release: async () => { await timedFetch(endpoint.href, { method: 'DELETE' }, 5000).catch(() => {}); } };
  }
  await downloadWorker();
  const cache = await caches.open(DOWNLOAD_CACHE);
  const headers = { ...downloadHeaders(filename, blob.type, blob.size), 'X-Gridfit-Download-Created': String(Date.now()) };
  await cache.put(url, new Response(blob, { headers }));
  return { url, expiresAt: Date.now() + 50 * 60_000, release: async () => { await cache.delete(url); } };
}

async function timedFetch(url: string, options: RequestInit, ms: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try { return await fetch(url, { ...options, signal: controller.signal }); }
  finally { clearTimeout(timer); }
}

/** Verify the active worker can serve the file before offering a download link. */
async function downloadWorker(): Promise<void> {
  const unavailable = () => new Error('A named download is not available yet. Try again, or use Save as. If this continues, reload Gridfit in your browser.');
  if (!('serviceWorker' in navigator) || !('caches' in globalThis)) throw unavailable();
  const sw = navigator.serviceWorker;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onChange: (() => void) | undefined;
  try {
    const worker = await Promise.race([
      sw.ready.then(() => sw.controller ?? new Promise<ServiceWorker>((resolve) => {
        onChange = () => { if (sw.controller) resolve(sw.controller); };
        sw.addEventListener('controllerchange', onChange);
        onChange();
      })),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(unavailable()), 20_000); }),
    ]);
    const supported = await new Promise<boolean>((resolve) => {
      const channel = new MessageChannel();
      const done = (value: boolean) => { clearTimeout(wait); channel.port1.close(); channel.port2.close(); resolve(value); };
      const wait = setTimeout(() => done(false), 2000);
      channel.port1.onmessage = (event) => done(event.data?.downloads === true);
      try { worker.postMessage({ type: 'download-support' }, [channel.port2]); }
      catch { done(false); }
    });
    if (!supported) throw unavailable();
  } finally {
    clearTimeout(timer);
    if (onChange) sw.removeEventListener('controllerchange', onChange);
  }
}
