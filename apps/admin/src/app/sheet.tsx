'use client';
import { type ReactNode, useEffect, useId, useRef } from 'react';
import { useT } from '../l10n/provider';
import { Icon } from './ui';

/** A short task over the screen: in the middle of a computer's screen, from the bottom of a phone's. Escape closes it; a press beside it does not, so nothing typed is lost. */
export default function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const t = useT(), box = useRef<HTMLDialogElement>(null), name = useId();
  useEffect(() => { const dialog = box.current; dialog?.showModal(); return () => dialog?.close(); }, []);
  return <dialog ref={box} className="sheet" aria-labelledby={name} onCancel={event => { event.preventDefault(); onClose(); }}>
    <header><h2 id={name}>{title}</h2><button type="button" className="icon-button" aria-label={t('اقفل')} onClick={onClose}><Icon name="close" /></button></header>{children}</dialog>;
}
