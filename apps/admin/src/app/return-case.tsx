'use client';
import { useI18n } from '../l10n/provider';
import { type FormEvent, useId, useState } from 'react';
import { actionForms, caseStates, eventLabels, reasonLabels, type ReturnCase } from './recovery.mjs';
import { placeName } from './names.mjs';
import { Badge } from './ui';
import { Select } from './select';

export type CaseStep = { action: string; reason?: string; note?: string };
export default function ReturnCaseCard({ row, busy, locked, onStep, hot }: { row: ReturnCase; busy: boolean; locked: boolean; onStep: (row: ReturnCase, step: CaseStep) => void; hot?: boolean }) {
  const { t, money } = useI18n();
  const [action, setAction] = useState(''), [confirmed, setConfirmed] = useState(false);
  const formId = useId(), state = caseStates[row.state], form = actionForms[action];
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); if (!form || !confirmed) return;
    const values = new FormData(event.currentTarget), reason = String(values.get('reason') ?? ''), note = String(values.get('note') ?? '').trim();
    onStep(row, { action, ...(reason ? { reason } : {}), ...(note ? { note } : {}) });
  };
  return <article className="case-card" data-hot={hot || undefined}>
    <header><div><h3>{placeName(row.vendorName, row.branchLabel)}</h3><p>{row.origin === 'CANCELLATION' ? t('مرتجع إلغاء قبل التسليم') : t('مشكلة بعد التسليم')} • {t(reasonLabels[row.reason])}</p></div><Badge tone={state.tone}>{t(state.label)}</Badge></header>
    <ul className="line-items">{row.items.map((item, index) => <li key={index}><span>{item.name}</span><bdi>× {item.qty}</bdi></li>)}</ul>
    <p className="case-total"><span>{t('قيمة البضاعة في السجل')}</span><bdi>{money(row.goodsPiasters)}</bdi></p>
    <p className="small-note">{t('القيمة للتعريف بس. السجل ده مش استرداد ومش قرار بمين يتحمل التكلفة.')}</p>
    <details open={!row.isClosed}><summary>{t('سجل الخطوات ({count})', { count: row.events.length })}</summary><ol className="timeline">{row.events.map(event => <li key={event.version}><strong>{t(eventLabels[event.kind])}{event.byMe && <> • {t('أنت')}</>}</strong>{event.reason && <span>{t(reasonLabels[event.reason] ?? event.reason)}</span>}{event.note && <blockquote>{event.note}</blockquote>}<time>{event.occurredAtCairo}</time></li>)}</ol></details>
    {row.actions.length > 0 && <div className="case-actions"><div className="button-row">{row.actions.filter(name => actionForms[name]).map(name => <button key={name} type="button" className={actionForms[name].danger ? 'danger' : ''} aria-expanded={action === name} aria-controls={formId} disabled={busy || locked} onClick={() => { setAction(action === name ? '' : name); setConfirmed(false); }}>{t(actionForms[name].label)}</button>)}</div>
      {form && <form id={formId} key={action} onSubmit={submit}>
        {form.reasons && <label>{t('السبب')}<Select name="reason" required defaultValue=""><option value="" disabled>{t('اختار السبب')}</option>{form.reasons.map(reason => <option key={reason} value={reason}>{t(reasonLabels[reason])}</option>)}</Select></label>}
        <label>{form.note ? t('أساس القرار') : t('ملاحظة (اختياري)')}<textarea name="note" required={form.note} maxLength={500} rows={3} placeholder={t('من غير أرقام أو بيانات شخصية')} /></label>
        <label className="check"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />{t(form.confirm)}</label>
        <button className="primary" disabled={busy || locked || !confirmed}>{t('تسجيل: {action}', { action: form.label })}</button></form>}</div>}
  </article>;
}
