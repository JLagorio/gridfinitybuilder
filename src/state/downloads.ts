import { create } from 'zustand';
import { sanitizeDownloadName } from '../lib/downloads';
import { publishDownload, type DownloadLink } from '../lib/downloadTransport';

export interface PreparedDownload {
  id: number;
  filename: string;
  type: string;
  size: number;
  blob: Blob;
  url: string | null;
}
export const useDownloads = create<{
  current: PreparedDownload | null;
  status: 'ready' | 'saving' | 'saved';
  error: string | null;
  preparing: boolean;
  downloadError: string | null;
}>(() => ({ current: null, status: 'ready', error: null, preparing: false, downloadError: null }));

let nextId = 0;
let linkRequest = 0;
let activeLink: DownloadLink | undefined;
let expiryTimer: ReturnType<typeof setTimeout> | undefined;

function releaseLink(): void {
  clearTimeout(expiryTimer);
  linkRequest++;
  void activeLink?.release().catch(() => {});
  activeLink = undefined;
}

/** Publish once, and discard a slow result if the user has already replaced/dismissed it. */
async function prepareLink(file: PreparedDownload): Promise<void> {
  const request = ++linkRequest;
  useDownloads.setState({ preparing: true, downloadError: null });
  try {
    const link = await publishDownload(file.blob, file.filename);
    if (request !== linkRequest || useDownloads.getState().current?.id !== file.id) {
      await link.release();
      return;
    }
    activeLink = link;
    useDownloads.setState({ current: { ...file, url: link.url }, preparing: false });
    // Server/cache retention is bounded; keep the bytes here and offer a fresh
    // link before an old URL can navigate to an expired-file response.
    if (link.expiresAt !== undefined) expiryTimer = setTimeout(() => {
      if (useDownloads.getState().current?.id !== file.id) return;
      releaseLink();
      useDownloads.setState((state) => ({
        current: { ...file, url: null },
        downloadError: state.status === 'saved' ? null : 'This download link expired. Choose Retry download to prepare it again.',
      }));
    }, Math.max(0, link.expiresAt - Date.now()));
  } catch (error) {
    if (request !== linkRequest || useDownloads.getState().current?.id !== file.id) return;
    useDownloads.setState({ preparing: false, downloadError: error instanceof Error ? error.message : 'The download could not be prepared. Try again.' });
  }
}

export function retryDownload(): void {
  const { current, preparing } = useDownloads.getState();
  if (current && !current.url && !preparing) void prepareLink(current);
}

/** Keep the finished file available for a fresh, explicit save action. */
export function prepareDownload(bytes: Uint8Array, filename: string, type = 'application/octet-stream'): PreparedDownload {
  const mime = type.split(';', 1)[0].trim().toLowerCase();
  const validType = /^[\w!#$&^_.+-]+\/[\w!#$&^_.+-]+$/.test(mime) ? mime : 'application/octet-stream';
  const blob = new Blob([bytes as BlobPart], { type: validType });
  const current = { id: ++nextId, filename: sanitizeDownloadName(filename, validType), type: validType, size: blob.size, blob, url: null };
  releaseLink();
  useDownloads.setState({ current, status: 'ready', error: null, downloadError: null });
  void prepareLink(current);
  return current;
}

/** Dismissing an older notice must not remove a newer export. */
export function dismissDownload(id?: number): void {
  const current = useDownloads.getState().current;
  if (!current || (id !== undefined && id !== current.id)) return;
  releaseLink();
  useDownloads.setState({ current: null, status: 'ready', error: null, preparing: false, downloadError: null });
}

interface SaveSink {
  write(blob: Blob): Promise<void>;
  close(): Promise<void>;
  abort?(): Promise<void>;
}
type SavePicker = (options: {
  suggestedName: string;
  types: { description: string; accept: Record<string, string[]> }[];
}) => Promise<{ createWritable(): Promise<SaveSink> }>;

function nativePicker(): SavePicker | undefined {
  if (typeof window === 'undefined') return;
  const pick = (window as Window & { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
  return typeof pick === 'function' ? pick.bind(window) : undefined;
}
export const canSaveDownloadAs = () => !!nativePicker();

/** The link remains available: a browser download request cannot confirm a save. */
function requestDownload(current: PreparedDownload): void {
  if (!current.url) throw new Error('The download is still being prepared. Please try again when its link is ready.');
  const a = document.createElement('a');
  a.href = current.url;
  a.download = current.filename;
  a.hidden = true;
  document.body.appendChild(a);
  try { a.click(); } finally { a.remove(); }
}

/**
 * Call directly from a click. The picker opens before the first await, while
 * that click still has browser activation; the completed bytes are already here.
 * "downloaded" means requested through the browser, never confirmed saved.
 */
export async function saveDownloadAs(): Promise<'saved' | 'downloaded' | 'cancelled' | 'failed' | 'empty'> {
  const current = useDownloads.getState().current;
  if (!current) return 'empty';
  const update = (status: 'ready' | 'saving' | 'saved', error: string | null = null) => {
    if (useDownloads.getState().current?.id === current.id) useDownloads.setState({ status, error });
  };
  update('saving');
  let sink: SaveSink | undefined;
  try {
    const pick = nativePicker();
    if (!pick) {
      requestDownload(current);
      update('ready');
      return 'downloaded';
    }
    const extension = current.filename.match(/\.[a-z\d]{1,16}$/i)![0];
    const handle = await pick({
      suggestedName: current.filename,
      types: [{ description: `${extension.slice(1).toUpperCase()} file`, accept: { [current.type]: [extension] } }],
    });
    sink = await handle.createWritable();
    await sink.write(current.blob);
    await sink.close();
    update('saved');
    return 'saved';
  } catch (error) {
    // Abort unfinished writes so failed saves do not replace an existing file.
    try { await sink?.abort?.(); } catch { /* Preserve the original save failure. */ }
    if (!sink && error && typeof error === 'object' && 'name' in error && error.name === 'AbortError') {
      update('ready');
      return 'cancelled';
    }
    const message = error instanceof Error ? error.message : 'The file could not be saved. Try again or use the download link.';
    update('ready', message);
    return 'failed';
  }
}
