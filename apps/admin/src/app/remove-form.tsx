'use client';
import { type ReactNode, useState } from 'react';
import { useT } from '../l10n/provider';

/** Taking something down asks why, for the log. */
export default function RemoveForm({ label, locked, onRemove, onCancel, children }: { label: string; locked: boolean; onRemove: (reason: string) => void; onCancel: () => void; children?: ReactNode }) {
  const t = useT();
  const [reason, setReason] = useState('');
  return <form className="edit-form" onSubmit={event => { event.preventDefault(); onRemove(reason.trim()); }}>
    {children}<label>{label}<input value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} autoComplete="off" /></label>
    <div className="button-row"><button className="danger" disabled={locked || !reason.trim()}>{t('شيل')}</button><button type="button" onClick={onCancel}>{t('رجوع')}</button></div>
  </form>;
}
