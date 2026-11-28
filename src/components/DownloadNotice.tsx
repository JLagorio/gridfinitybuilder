import { useEffect, useRef } from 'react';
import { canSaveDownloadAs, dismissDownload, retryDownload, saveDownloadAs, useDownloads } from '../state/downloads';
import './downloadNotice.css';

/** Keep the generated file available until a real user gesture saves it. */
export function DownloadNotice() {
  const { current, status, error, preparing, downloadError } = useDownloads();
  const dialog = useRef<HTMLDivElement>(null);
  const id = current?.id;
  useEffect(() => {
    if (id === undefined) return;
    const before = document.activeElement as HTMLElement | null;
    dialog.current?.querySelector<HTMLElement>('button, a')?.focus();
    return () => { if (before?.isConnected) before.focus(); };
  }, [id]);
  if (!current) return null;
  const saving = status === 'saving';
  const picker = canSaveDownloadAs();
  const size = current.size < 1024 ? `${current.size} bytes`
    : current.size < 1024 * 1024 ? `${(current.size / 1024).toFixed(1)} KB`
      : `${(current.size / (1024 * 1024)).toFixed(1)} MB`;
  const close = () => { if (!saving) dismissDownload(current.id); };
  return <div className="download-overlay" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
    <div className="download-dialog" ref={dialog} role="dialog" aria-modal="true" aria-labelledby="download-title" onKeyDown={(e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      if (e.key === 'Tab') {
        const items = [...(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]') ?? [])];
        const target = e.shiftKey && document.activeElement === items[0] ? items.at(-1)
          : !e.shiftKey && document.activeElement === items.at(-1) ? items[0] : undefined;
        if (target) { e.preventDefault(); target.focus(); }
      }
    }}>
      <h2 id="download-title">{status === 'saved' ? 'File saved' : 'Your file is ready'}</h2>
      <p className="download-filename">{current.filename}</p>
      <p className="muted small">{size} · {current.filename.split('.').at(-1)?.toUpperCase()}</p>
      {status !== 'saved' && <p className="small">{picker
        ? 'Choose Save as to select a folder and keep the filename and extension.'
        : 'Save the file below. Keep its filename and extension so your slicer or other app can open it.'}</p>}
      {error && <p className="field-error" role="alert">{error}</p>}
      {downloadError && <p className="field-error" role="alert">{downloadError}</p>}
      {preparing && <p className="muted small" role="status">Preparing download…</p>}
      <div className="download-actions">
        {picker && <button className="primary" disabled={saving} onClick={() => { void saveDownloadAs(); }}>{saving ? 'Saving…' : 'Save as…'}</button>}
        {!saving && current.url && <a className={`download-file${picker ? '' : ' primary'}`} href={current.url} download={current.filename}>Download {current.filename}</a>}
        {!saving && downloadError && <button onClick={retryDownload}>Retry download</button>}
        <button disabled={saving} onClick={close}>{status === 'saved' ? 'Close' : 'Dismiss'}</button>
      </div>
    </div>
  </div>;
}
