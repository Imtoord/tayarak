'use client';
import { useT } from '../l10n/provider';
import { type FormEvent, type ReactNode, useState } from 'react';
import type { FormValues } from './management.mjs';
import { ApiError } from './web-session.mjs';

/** Every management change is audited, so each form asks for a reason. */
/** [reason]: something new explains itself, so the form does not ask and the audit log gets these words. */
export default function EditForm({ submit, busy, children, onSave, onCancel, onChange, reason }: { submit: string; busy: boolean; children: ReactNode; onSave: (values: FormValues, reason: string) => void; onCancel?: () => void; onChange?: (values: FormValues) => void; reason?: string }) {
  const t = useT();
  const [error, setError] = useState('');
  const read = (form: HTMLFormElement): FormValues => { const values: FormValues = Object.fromEntries(new FormData(form)); for (const box of form.querySelectorAll<HTMLInputElement>('input[type=checkbox]')) values[box.name] = box.checked; return values; };
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setError('');
    const values = read(event.currentTarget);
    try { onSave(values, reason ?? String(values.reason).trim()); } catch (problem) { setError(problem instanceof ApiError ? problem.message : t('راجع البيانات.')); }
  };
  return <form className="edit-form" onSubmit={save} onChange={event => onChange?.(read(event.currentTarget))}>
    <div className="field-grid">{children}</div>
    {reason === undefined && <label>{t('سبب التغيير')}<input name="reason" required maxLength={500} autoComplete="off" /></label>}
    {error && <p role="alert" className="portal-error">{t(error)}</p>}
    <div className="button-row"><button className="primary" disabled={busy}>{t(submit)}</button>{onCancel && <button type="button" disabled={busy} onClick={onCancel}>{t('رجوع')}</button>}</div></form>;
}
export function Field({ name, label, value, hint, required = true, decimal = true }: { name: string; label: string; value?: string; hint?: string; required?: boolean; decimal?: boolean }) {
  const t = useT();
  return <label>{t(label)}<input name={name} defaultValue={value} required={required} inputMode={decimal ? 'decimal' : 'text'} dir={decimal ? 'ltr' : undefined} maxLength={decimal ? 16 : 200} autoComplete="off" />{hint && <small>{t(hint)}</small>}</label>;
}
