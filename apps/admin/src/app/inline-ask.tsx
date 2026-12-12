'use client';
import { useState } from 'react';
import { useI18n } from '../l10n/provider';
import { askProblem, noteLimit } from './ask-rules.mjs';

/**
 * 1.0.0 re-test: one question asked on the page, under the row it is about, instead of the browser's confirm() or
 * prompt(). It has a visible label, 48 px buttons (.return-form), a check before sending, and a way back.
 * [label] and [submit] are already translated. Without [field] it only asks to confirm.
 */
export type Ask = {
  id: string;
  label: string;
  submit: string;
  field?: 'note' | 'reference';
  required?: boolean;
  maxLength?: number;
  empty?: string;
  danger?: boolean;
  send: (value: string) => void;
};
type Open = Ask & { value: string; problem: string | null };

export function useAsk() {
  const [ask, setAsk] = useState<Open | null>(null);
  return { ask, setAsk, open: (next: Ask) => setAsk({ ...next, value: '', problem: null }), close: () => setAsk(null) };
}

export function AskForm({ asking, id, busy }: { asking: ReturnType<typeof useAsk>; id: string; busy: boolean }) {
  const { t } = useI18n();
  const { ask, setAsk, close } = asking;
  if (!ask || ask.id !== id) return null;
  const field = `ask-${id.replace(/[^A-Za-z0-9_-]/g, '_')}`, max = ask.maxLength ?? noteLimit;
  const submit = () => {
    const value = ask.value.trim();
    const problem = ask.field ? askProblem(value, { required: ask.required ?? true, maxLength: max, empty: ask.empty }) : null;
    if (problem) { setAsk({ ...ask, problem }); return; }
    close();
    ask.send(value);
  };
  const described = ask.problem ? `${field}-problem` : undefined;
  return <form className="return-form" noValidate aria-labelledby={`${field}-label`} onSubmit={e => { e.preventDefault(); submit(); }}>
    {ask.field
      ? <label id={`${field}-label`} htmlFor={field}>{ask.label}</label>
      : <p id={`${field}-label`}>{ask.label}</p>}
    {ask.field === 'note' && <textarea id={field} value={ask.value} maxLength={max} required={ask.required ?? true} autoFocus aria-invalid={!!ask.problem} aria-describedby={described} onChange={e => setAsk({ ...ask, value: e.target.value, problem: null })} />}
    {ask.field === 'reference' && <input id={field} value={ask.value} maxLength={max} required={ask.required ?? true} autoFocus aria-invalid={!!ask.problem} aria-describedby={described} onChange={e => setAsk({ ...ask, value: e.target.value, problem: null })} />}
    {ask.problem && <p id={described} role="alert" className="portal-error">{t(ask.problem)}</p>}
    <div className="button-row"><button className={ask.danger ? undefined : 'primary'} disabled={busy} autoFocus={!ask.field}>{ask.submit}</button><button type="button" disabled={busy} onClick={close}>{t('رجوع')}</button></div>
  </form>;
}
