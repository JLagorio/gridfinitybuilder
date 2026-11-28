import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';

/** Drawer names must work in embedded browsers without native prompt support. */
export function DrawerNameDialog({ title, initialName, submitLabel, returnFocus, onSubmit, onClose }: {
  title: string;
  initialName: string;
  submitLabel: string;
  returnFocus: RefObject<HTMLButtonElement | null>;
  onSubmit: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(initialName);
  const id = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const trigger = returnFocus.current;
    const panel = dialog.current;
    input.current?.focus();
    input.current?.select();
    // Restore focus after React has removed the form, not during its cleanup.
    return () => queueMicrotask(() => {
      if (!panel?.isConnected && trigger?.isConnected) trigger.focus();
    });
  }, [returnFocus]);

  return createPortal(
    <div className="overlay" onPointerDown={(e) => {
      if (e.target === e.currentTarget) { e.preventDefault(); onClose(); }
    }}>
      <div ref={dialog} className="overlay-card drawer-name-dialog" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); onClose(); }
        if (e.key === 'Tab') {
          const items = [...(dialog.current?.querySelectorAll<HTMLElement>('button, input') ?? [])];
          const target = e.shiftKey && document.activeElement === items[0] ? items.at(-1)
            : !e.shiftKey && document.activeElement === items.at(-1) ? items[0] : undefined;
          if (target) { e.preventDefault(); target.focus(); }
        }
      }}>
        <header>
          <h2 id={`${id}-title`}>{title}</h2>
          <button type="button" className="icon-button" aria-label="Close" onClick={onClose}>×</button>
        </header>
        <form onSubmit={(e) => { e.preventDefault(); onSubmit(name); }}>
          <div className="field">
            <label className="field-label" htmlFor={`${id}-name`}>Drawer name</label>
            <div className="input-wrap">
              <input ref={input} id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
            </div>
          </div>
          <div className="drawer-name-actions">
            <button type="button" onClick={onClose}>Cancel</button>
            <button type="submit" className="primary">{submitLabel}</button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
