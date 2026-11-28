import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canSaveDownloadAs, dismissDownload, prepareDownload, retryDownload, saveDownloadAs, useDownloads } from '../src/state/downloads';

import { publishDownload } from '../src/lib/downloadTransport';

vi.mock('../src/lib/downloadTransport', () => ({ publishDownload: vi.fn() }));
const published = new Map<string, Blob>();
let nextLink = 0;
const bytes = new TextEncoder().encode('printable model bytes');
type PickerOptions = { suggestedName: string; types: { accept: Record<string, string[]> }[] };
type Sink = { write(blob: Blob): Promise<void>; close(): Promise<void>; abort?(): Promise<void> };
type Handle = { createWritable(): Promise<Sink> };
let links: { filename: string; url: string }[];
let clickError: Error | null;

beforeEach(() => {
  links = [];
  clickError = null;
  published.clear();
  vi.mocked(publishDownload).mockReset().mockImplementation(async (blob, filename) => {
    const url = `https://gridfit.test/__gridfit_downloads/${++nextLink}/${encodeURIComponent(filename)}`;
    published.set(url, blob);
    return { url, release: async () => { published.delete(url); } };
  });
  vi.stubGlobal('fetch', async (url: string) => {
    const blob = published.get(url);
    if (!blob) throw new Error('Download no longer available');
    return new Response(blob);
  });
  vi.stubGlobal('window', {});
  // Browser publication and the OS picker are boundaries; file bytes remain real.
  vi.stubGlobal('document', {
    body: { appendChild() {} },
    createElement: () => ({
      href: '', download: '',
      click() {
        if (clickError) throw clickError;
        links.push({ filename: this.download, url: this.href });
      },
      remove() {},
    }),
  });
});
afterEach(async () => {
  dismissDownload();
  await Promise.resolve();
  await Promise.resolve();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const picker = (fn: (options: PickerOptions) => Promise<Handle>) => vi.stubGlobal('window', { showSaveFilePicker: fn });
const waitReady = async () => {
  await vi.waitFor(() => expect(useDownloads.getState().current?.url).toMatch(/^https:/));
  return useDownloads.getState().current!;
};
const ready = async () => {
  prepareDownload(bytes, 'gridfit-board.3mf', 'model/3mf');
  const file = useDownloads.getState().current;
  expect(file).not.toBeNull();
  return waitReady();
};

describe('prepared downloads', () => {
  it('retains named, typed bytes without starting another automatic browser download', async () => {
    prepareDownload(bytes, 'Skådis board.3mf', 'model/3mf');
    await waitReady();
    const { current, status, error } = useDownloads.getState();
    expect(current).toMatchObject({ filename: 'Skådis board.3mf', type: 'model/3mf', size: bytes.length });
    expect(status).toBe('ready');
    expect(error).toBeNull();
    expect(links).toEqual([]);
    expect(await current!.blob.text()).toBe('printable model bytes');
    expect(await (await fetch(current!.url!)).text()).toBe('printable model bytes');
  });

  it.each([
    ['  Skådis / board:42?.3mf  ', 'model/3mf', 'Skådis - board-42-.3mf'],
    ['CON.stl', 'model/stl', '_CON.stl'],
    [' .3mf ', 'model/3mf', 'gridfit-export.3mf'],
    ['... ', 'model/stl', 'gridfit-export.stl'],
    ['plate', 'model/step', 'plate.step'],
    ['my project.gridfit.json', 'application/json', 'my project.gridfit.json'],
  ])('preserves a usable extension when sanitizing %s', (name, type, expected) => {
    prepareDownload(bytes, name, type);
    expect(useDownloads.getState().current?.filename).toBe(expected);
  });

  it('fits long Unicode names into filesystem limits without losing the project extension', () => {
    prepareDownload(bytes, `${'工具'.repeat(200)}.gridfit.json`, 'application/json');
    const name = useDownloads.getState().current?.filename ?? '';
    expect(name).toMatch(/^工具.*\.gridfit\.json$/);
    expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(255);
    expect(name).not.toContain('\uFFFD');
  });

  it('keeps the prepared URL usable after a user has taken time to choose a destination', async () => {
    const file = await ready();
    vi.useFakeTimers();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await (await fetch(file.url!)).text()).toBe('printable model bytes');
  });

  it('releases replaced and dismissed URLs without allowing an old notice to dismiss the new file', async () => {
    const first = await ready();
    prepareDownload(new Uint8Array([4, 5]), 'other.stl', 'model/stl');
    const second = await waitReady();
    expect(second).not.toBeNull();
    expect(second.id).not.toBe(first.id);
    await expect(fetch(first.url!)).rejects.toThrow();
    dismissDownload(first.id);
    expect(useDownloads.getState().current).toBe(second);
    expect(new Uint8Array(await (await fetch(second.url!)).arrayBuffer())).toEqual(new Uint8Array([4, 5]));
    dismissDownload(second.id);
    expect(useDownloads.getState().current).toBeNull();
    await expect(fetch(second.url!)).rejects.toThrow();
  });
  it('never offers an unnamed blob URL while publishing, and releases a dismissed slow result', async () => {
    let complete!: (link: { url: string; release(): Promise<void> }) => void;
    vi.mocked(publishDownload).mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }));
    const file = prepareDownload(bytes, 'plates.zip', 'application/zip');
    expect(useDownloads.getState()).toMatchObject({ current: { url: null }, preparing: true });
    dismissDownload(file.id);
    const release = vi.fn(async () => {});
    complete({ url: 'https://gridfit.test/plates.zip', release });
    await vi.waitFor(() => expect(release).toHaveBeenCalledOnce());
    expect(useDownloads.getState().current).toBeNull();
  });

  it('retires an expiring URL while keeping the file ready to publish again', async () => {
    vi.useFakeTimers();
    const release = vi.fn(async () => {});
    vi.mocked(publishDownload).mockResolvedValueOnce({ url: 'https://gridfit.test/plates.zip', expiresAt: Date.now() + 1000, release });
    prepareDownload(bytes, 'plates.zip', 'application/zip');
    await Promise.resolve();
    expect(useDownloads.getState().current?.url).toBe('https://gridfit.test/plates.zip');
    await vi.advanceTimersByTimeAsync(1001);
    expect(release).toHaveBeenCalledOnce();
    expect(useDownloads.getState()).toMatchObject({ current: { filename: 'plates.zip', url: null }, downloadError: expect.stringContaining('expired') });
    retryDownload();
    await Promise.resolve();
    expect(useDownloads.getState().current?.url).toContain('/plates.zip');
    expect(useDownloads.getState().downloadError).toBeNull();
    expect(await useDownloads.getState().current!.blob.text()).toBe('printable model bytes');
  });

  it('keeps bytes after link preparation fails and retries without another export', async () => {
    vi.mocked(publishDownload).mockRejectedValueOnce(new Error('Download service unavailable'));
    prepareDownload(bytes, 'plates.zip', 'application/zip');
    await vi.waitFor(() => expect(useDownloads.getState().downloadError).toContain('unavailable'));
    expect(useDownloads.getState().current?.url).toBeNull();
    expect(links).toEqual([]);
    retryDownload();
    const file = await waitReady();
    expect(file.filename).toBe('plates.zip');
    expect(useDownloads.getState().downloadError).toBeNull();
    expect(await file.blob.text()).toBe('printable model bytes');
  });

});

describe('saving a prepared download', () => {
  it('opens the picker synchronously with the real filename and extension, then saves those bytes', async () => {
    const file = await ready();
    let opened: PickerOptions | undefined;
    let written = '';
    let closed = false;
    picker(async (options) => {
      opened = options;
      return { createWritable: async () => ({ write: async (blob) => { written = await blob.text(); }, close: async () => { closed = true; } }) };
    });
    expect(canSaveDownloadAs()).toBe(true);
    const saving = saveDownloadAs();
    expect(opened).toMatchObject({ suggestedName: 'gridfit-board.3mf', types: [{ accept: { 'model/3mf': ['.3mf'] } }] });
    expect(useDownloads.getState().status).toBe('saving');
    expect(await saving).toBe('saved');
    expect(written).toBe('printable model bytes');
    expect(closed).toBe(true);
    expect(useDownloads.getState()).toMatchObject({ current: expect.objectContaining({ id: file.id }), status: 'saved', error: null });
    expect(links).toEqual([]);
  });

  it('keeps a cancelled save ready for another try without downloading or reporting an error', async () => {
    const file = await ready();
    picker(async () => { throw new DOMException('User cancelled', 'AbortError'); });
    expect(await saveDownloadAs()).toBe('cancelled');
    expect(useDownloads.getState()).toMatchObject({ current: expect.objectContaining({ id: file.id }), status: 'ready', error: null });
    expect(links).toEqual([]);
    expect(await (await fetch(file.url!)).text()).toBe('printable model bytes');
  });

  it.each(['write', 'close'] as const)('retains bytes and aborts an unsuccessful %s so saving can be retried', async (stage) => {
    const file = await ready();
    let aborted = false;
    picker(async () => ({ createWritable: async () => ({
      write: async () => { if (stage === 'write') throw new Error('Disk is full'); },
      close: async () => { if (stage === 'close') throw new Error('Disk is full'); },
      abort: async () => { aborted = true; },
    }) }));
    expect(await saveDownloadAs()).toBe('failed');
    expect(aborted).toBe(true);
    expect(useDownloads.getState()).toMatchObject({ current: expect.objectContaining({ id: file.id }), status: 'ready', error: expect.stringContaining('Disk is full') });
    let written = '';
    picker(async () => ({ createWritable: async () => ({ write: async (blob) => { written = await blob.text(); }, close: async () => {} }) }));
    expect(await saveDownloadAs()).toBe('saved');
    expect(written).toBe('printable model bytes');
    expect(useDownloads.getState().error).toBeNull();
  });

  it('does not mark a replacement file as saved when an earlier native save finishes', async () => {
    await ready();
    let finish!: () => void;
    picker(async () => ({ createWritable: async () => ({ write: async () => {}, close: () => new Promise<void>((resolve) => { finish = resolve; }) }) }));
    const saving = saveDownloadAs();
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    prepareDownload(new Uint8Array([9]), 'new.stl', 'model/stl');
    finish();
    expect(await saving).toBe('saved');
    expect(useDownloads.getState()).toMatchObject({ current: { filename: 'new.stl' }, status: 'ready', error: null });
  });

  it('requests a named download only on the explicit save action when native saving is unavailable', async () => {
    const file = await ready();
    expect(canSaveDownloadAs()).toBe(false);
    expect(links).toEqual([]);
    expect(await saveDownloadAs()).toBe('downloaded');
    expect(links).toEqual([{ filename: 'gridfit-board.3mf', url: file.url }]);
    expect(useDownloads.getState()).toMatchObject({ current: expect.objectContaining({ id: file.id }), status: 'ready', error: null });
    expect(await (await fetch(file.url!)).text()).toBe('printable model bytes');
  });

  it('keeps an explicitly rejected browser download available and reports the error', async () => {
    const file = await ready();
    clickError = new Error('Downloads blocked');
    expect(await saveDownloadAs()).toBe('failed');
    expect(useDownloads.getState()).toMatchObject({ current: expect.objectContaining({ id: file.id }), status: 'ready', error: expect.stringContaining('Downloads blocked') });
    clickError = null;
    expect(await saveDownloadAs()).toBe('downloaded');
    expect(useDownloads.getState().error).toBeNull();
  });
});
