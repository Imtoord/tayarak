'use client';
import { msg } from '../../../l10n/text.mjs';
import { useI18n, useT } from '../../../l10n/provider';
import { type FormEvent, useState } from 'react';
import { adjustmentReasons, answerForms, cycleLabels, eventLabels, ordersText, pounds, reasonLabels, type Settlement, settlementStates, vehicleLabels } from '../../settlements.mjs';
import { Badge } from '../../ui';
import { Select } from '../../select';

const statementCycles: Record<string, string> = { WEEKLY: msg('كشف أسبوعي'), MONTHLY: msg('كشف شهري') };
export function SettlementHead({ row }: { row: Settlement }) {
  const { t, date } = useI18n(), when = (iso: string | undefined, label: string) => iso ? date(iso, 'shortDateTime') : label;
  const state = settlementStates[row.state];
  return <header><div><h3>{row.riderName}</h3><p>{t(vehicleLabels[row.vehicleType])} • {t(statementCycles[row.cycle] ?? cycleLabels[row.cycle])}{row.closeKind === 'EARLY' && <> • {t('اتقفل بدري')}</>}</p><p className="period">{t('من')} {when(row.periodStart, row.periodStartCairo)}<br />{t('لحد')} {when(row.periodEnd, row.periodEndCairo)}</p></div><Badge tone={state.tone}>{t(state.label)}</Badge></header>;
}
/** Commission and adjustments only. Goods money is never added to this balance. */
export function SettlementMoney({ row }: { row: Settlement }) {
  const t = useT();
  return <dl className="finance-balances">
    <div><dt>{t('رسوم توصيل {orders}', { orders: ordersText(row.deliveries) })}</dt><dd>{t(pounds(row.deliveryFeePiasters))}</dd></div>
    <div><dt>{t('نصيب المندوب')}</dt><dd>{t(pounds(row.riderEarningsPiasters))}</dd></div>
    <div><dt>{t('عمولة طيارك')}</dt><dd>{t(pounds(row.commissionPiasters))}</dd></div>
    {row.adjustmentsPiasters !== 0 && <div><dt>{t('تعديلات اتوافق عليها')}</dt><dd>{t(pounds(row.adjustmentsPiasters))}</dd></div>}
    <div><dt>{t('سداد اتأكد')}</dt><dd>{t(pounds(row.paidPiasters))}</dd></div>
    <div className="grand"><dt>{row.balancePiasters < 0 ? t('رصيد للمندوب عند طيارك') : t('باقي على المندوب')}</dt><dd>{t(pounds(Math.abs(row.balancePiasters)))}</dd></div></dl>;
}
/** One answer to an open step: the note (required for a refusal), the reviewed checkbox, then the record button. */
export function AnswerForm({ action, off, onSubmit }: { action: string; off: boolean; onSubmit: (note: string) => void }) {
  const t = useT(), form = answerForms[action], [confirmed, setConfirmed] = useState(false);
  return <form className="case-actions" onSubmit={event => { event.preventDefault(); if (confirmed) onSubmit(String(new FormData(event.currentTarget).get('note') ?? '').trim()); }}>
    <label>{form.note ? t('السبب') : t('ملاحظة (اختياري)')}<textarea name="note" required={form.note} maxLength={500} rows={2} placeholder={t('من غير أرقام حسابات أو بيانات شخصية')} /></label>
    <label className="check"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />{t(form.confirm)}</label>
    <button className="primary" disabled={off || !confirmed}>{t('تسجيل: {action}', { action: t(form.label) })}</button></form>;
}
export type Answer = { event: Settlement['events'][number]; action: string; note: string };
export type Adjustment = { direction: string; amount: string; reason: string; note: string };
/** [onAdjust] answers with why the adjustment was not sent, or '' when it was: the words stand beside the button. */
export default function Statement({ row, busy, locked, onAnswer, onAdjust }: { row: Settlement; busy: boolean; locked: boolean; onAnswer: (answer: Answer) => void; onAdjust: (adjustment: Adjustment) => string }) {
  const { t, date } = useI18n();
  const [open, setOpen] = useState(''), [confirmed, setConfirmed] = useState(false), [problem, setProblem] = useState(''), off = busy || locked;
  const choose = (name: string) => { setOpen(open === name ? '' : name); setConfirmed(false); setProblem(''); };
  const value = (event: FormEvent<HTMLFormElement>, name: string) => String(new FormData(event.currentTarget).get(name) ?? '').trim();
  const check = (label: string) => <label className="check"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />{label}</label>;
  return <><h4>{t('سجل الكشف')}</h4><ol className="timeline">{row.events.map(event => {
    const [version, action] = open.split(':'), form = version === String(event.version) ? answerForms[action] : undefined;
    return <li key={event.version}><strong>{t(eventLabels[event.kind])}{event.byMe && <> • {t('أنت')}</>}</strong>
      {event.amountPiasters !== null && <b className="event-amount">{t(pounds(event.amountPiasters))}</b>}
      {event.reason && <span>{t(reasonLabels[event.reason])}</span>}{event.note && <blockquote>{event.note}</blockquote>}<time>{event.occurredAt ? date(event.occurredAt, 'shortDateTime') : event.occurredAtCairo}</time>
      {event.open && event.kind === 'ADJUSTMENT_PROPOSED' && event.byMe && <span>{t('الموافقة لازم تكون من حد تاني غيرك.')}</span>}
      {event.actions.length > 0 && <div className="button-row">{event.actions.filter(name => answerForms[name]).map(name => <button key={name} type="button" className={answerForms[name].danger ? 'danger' : ''} aria-expanded={open === `${event.version}:${name}`} disabled={off} onClick={() => choose(`${event.version}:${name}`)}>{t(answerForms[name].label)}</button>)}</div>}
      {form && <form className="case-actions" key={open} onSubmit={e => { e.preventDefault(); if (confirmed) onAnswer({ event, action, note: value(e, 'note') }); }}>
        <label>{form.note ? t('السبب') : t('ملاحظة (اختياري)')}<textarea name="note" required={form.note} maxLength={500} rows={2} placeholder={t('من غير أرقام حسابات أو بيانات شخصية')} /></label>{check(t(form.confirm))}
        <button className="primary" disabled={off || !confirmed}>{t('تسجيل: {action}', { action: form.label })}</button></form>}</li>;
  })}</ol>
    {row.actions.includes('ADJUSTMENT_PROPOSED') && <div className="case-actions"><button type="button" aria-expanded={open === 'adjust'} disabled={off} onClick={() => choose('adjust')}>{t('اقتراح تعديل على العمولة')}</button>
      {open === 'adjust' && <form onSubmit={e => { e.preventDefault(); if (confirmed) setProblem(onAdjust({ direction: value(e, 'direction'), amount: value(e, 'amount'), reason: value(e, 'reason'), note: value(e, 'note') })); }}>
        <fieldset><legend>{t('اتجاه التعديل')}</legend><label className="check"><input type="radio" name="direction" value="LESS" defaultChecked />{t('يقلل اللي على المندوب')}</label><label className="check"><input type="radio" name="direction" value="MORE" />{t('يزوّد اللي على المندوب')}</label></fieldset>
        <label>{t('المبلغ بالجنيه')}<input name="amount" inputMode="decimal" dir="ltr" required maxLength={32} autoComplete="off" /></label>
        <label>{t('السبب')}<Select name="reason" required defaultValue=""><option value="" disabled>{t('اختار السبب')}</option>{adjustmentReasons.map(reason => <option key={reason} value={reason}>{t(reasonLabels[reason])}</option>)}</Select></label>
        <label>{t('التفاصيل')}<textarea name="note" required maxLength={500} rows={3} placeholder={t('من غير أرقام حسابات أو بيانات شخصية')} /></label>
        {check(t('التعديل مش هيتحسب غير لما حد تاني من الإدارة أو المالية يوافق عليه.'))}{problem && <p role="alert" className="portal-error">{t(problem)}</p>}<button className="primary" disabled={off || !confirmed}>{t('إرسال للمراجعة')}</button></form>}</div>}</>;
}
