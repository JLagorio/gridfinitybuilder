/** Shared by the page, the development server and the offline download service. */
export const DOWNLOAD_PATH = '__gridfit_downloads/';
export const DOWNLOAD_CACHE = 'gridfit-downloads-v1';

const extensions: Record<string, string> = {
  'model/3mf': '.3mf', 'model/stl': '.stl', 'model/step': '.step',
  'application/zip': '.zip', 'application/json': '.json',
  'text/csv': '.csv', 'text/plain': '.txt', 'image/svg+xml': '.svg',
};

const mimeType = (raw: string): string => {
  const type = raw.split(';', 1)[0].trim().toLowerCase();
  return /^[\w!#$&^_.+-]+\/[\w!#$&^_.+-]+$/.test(type) ? type : 'application/octet-stream';
};

/** A filesystem-safe leaf name, keeping its suffix even when the title is long. */
export function sanitizeDownloadName(raw: string, type = 'application/octet-stream'): string {
  const clean = raw.trim().replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '-').replace(/[. ]+$/, '');
  const suffix = clean.match(/\.gridfit\.json$|\.[a-z\d]{1,16}$/i)?.[0];
  const extension = suffix ?? extensions[mimeType(type)] ?? '.bin';
  let stem = (suffix ? clean.slice(0, -suffix.length) : clean).replace(/^[. ]+|[. ]+$/g, '') || 'gridfit-export';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem)) stem = '_' + stem;
  const encoder = new TextEncoder();
  const limit = 240 - encoder.encode(extension).length;
  let title = '';
  let length = 0;
  for (const char of stem) {
    length += encoder.encode(char).length;
    if (length > limit) break;
    title += char;
  }
  return title.trimEnd() + extension;
}

/** Preserve the filename in the response itself, even when a browser drops an anchor's download attribute. */
export function downloadHeaders(filename: string, type: string, size: number): Record<string, string> {
  const name = sanitizeDownloadName(filename, type);
  const ascii = name.replace(/[^\x20-\x7e]/g, '_');
  const encoded = encodeURIComponent(name).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return {
    'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`,
    'Content-Type': mimeType(type),
    'Content-Length': String(size),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
}
