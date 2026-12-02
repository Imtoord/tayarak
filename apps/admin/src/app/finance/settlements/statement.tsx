'use client';
import { type FormEvent, useState } from 'react';
import { adjustmentReasons, answerForms, cycleLabels, eventLabels, ordersText, pounds, reasonLabels, type Settlement, settlementStates, vehicleLabels } from '../../settlements.mjs';
import { Badge } from '../../ui';

export function SettlementHead({ row }: { row: Settlement }) {
  const state = settlementStates[row.state];
  return <header><div><h3>{row.riderName}</h3><p>{vehicleLabels[row.vehicleType]} • كشف {cycleLabels[row.cycle]}{row.closeKind === 'EARLY' && ' • اتقفل بدري'}</p><p className="period">من {row.periodStartCairo}<br />لحد {row.periodEndCairo}</p></div><Badge tone={state.tone}>{state.label}</Badge></header>;
}
/** Commission and adjustments only. Goods money is never added to this balance. */
export function SettlementMoney({ row }: { row: Settlement }) {
  return <dl className="finance-balances">
    <div><dt>رسوم توصيل {ordersText(row.deliveries)}</dt><dd>{pounds(row.deliveryFeePiasters)}</dd></div>
    <div><dt>نصيب المندوب</dt><dd>{pounds(row.riderEarningsPiasters)}</dd></div>
    <div><dt>عمولة طيارك</dt><dd>{pounds(row.commissionPiasters)}</dd></div>
    {row.adjustmentsPiasters !== 0 && <div><dt>تعديلات اتوافق عليها</dt><dd>{pounds(row.adjustmentsPiasters)}</dd></div>}
    <div><dt>سداد اتأكد</dt><dd>{pounds(row.paidPiasters)}</dd></div>
    <div className="grand"><dt>{row.balancePiasters < 0 ? 'رصيد للمندوب عند طيارك' : 'باقي على المندوب'}</dt><dd>{pounds(Math.abs(row.balancePiasters))}</dd></div></dl>;
}
export type Answer = { event: Settlement['events'][number]; action: string; note: string };
export type Adjustment = { direction: string; amount: string; reason: string; note: string };
export default function Statement({ row, busy, locked, onAnswer, onAdjust }: { row: Settlement; busy: boolean; locked: boolean; onAnswer: (answer: Answer) => void; onAdjust: (adjustment: Adjustment) => void }) {
  const [open, setOpen] = useState(''), [confirmed, setConfirmed] = useState(false), off = busy || locked;
  const choose = (name: string) => { setOpen(open === name ? '' : name); setConfirmed(false); };
  const value = (event: FormEvent<HTMLFormElement>, name: string) => String(new FormData(event.currentTarget).get(name) ?? '').trim();
  const check = (label: string) => <label className="check"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />{label}</label>;
  return <><h4>سجل الكشف</h4><ol className="timeline">{row.events.map(event => {
    const [version, action] = open.split(':'), form = version === String(event.version) ? answerForms[action] : undefined;
    return <li key={event.version}><strong>{eventLabels[event.kind]}{event.byMe && ' • أنت'}</strong>
      {event.amountPiasters !== null && <b className="event-amount">{pounds(event.amountPiasters)}</b>}
      {event.reason && <span>{reasonLabels[event.reason]}</span>}{event.note && <blockquote>{event.note}</blockquote>}<time>{event.occurredAtCairo}</time>
      {event.open && event.kind === 'ADJUSTMENT_PROPOSED' && event.byMe && <span>الموافقة لازم تكون من حد تاني غيرك.</span>}
      {event.actions.length > 0 && <div className="button-row">{event.actions.filter(name => answerForms[name]).map(name => <button key={name} type="button" className={answerForms[name].danger ? 'danger' : ''} aria-expanded={open === `${event.version}:${name}`} disabled={off} onClick={() => choose(`${event.version}:${name}`)}>{answerForms[name].label}</button>)}</div>}
      {form && <form className="case-actions" key={open} onSubmit={e => { e.preventDefault(); if (confirmed) onAnswer({ event, action, note: value(e, 'note') }); }}>
        <label>{form.note ? 'السبب' : 'ملاحظة (اختياري)'}<textarea name="note" required={form.note} maxLength={500} rows={2} placeholder="من غير أرقام حسابات أو بيانات شخصية" /></label>{check(form.confirm)}
        <button className="primary" disabled={off || !confirmed}>تسجيل: {form.label}</button></form>}</li>;
  })}</ol>
    {row.actions.includes('ADJUSTMENT_PROPOSED') && <div className="case-actions"><button type="button" aria-expanded={open === 'adjust'} disabled={off} onClick={() => choose('adjust')}>اقتراح تعديل على العمولة</button>
      {open === 'adjust' && <form onSubmit={e => { e.preventDefault(); if (confirmed) onAdjust({ direction: value(e, 'direction'), amount: value(e, 'amount'), reason: value(e, 'reason'), note: value(e, 'note') }); }}>
        <fieldset><legend>اتجاه التعديل</legend><label className="check"><input type="radio" name="direction" value="LESS" defaultChecked />يقلل اللي على المندوب</label><label className="check"><input type="radio" name="direction" value="MORE" />يزوّد اللي على المندوب</label></fieldset>
        <label>المبلغ بالجنيه<input name="amount" inputMode="decimal" dir="ltr" required maxLength={32} autoComplete="off" /></label>
        <label>السبب<select name="reason" required defaultValue=""><option value="" disabled>اختار السبب</option>{adjustmentReasons.map(reason => <option key={reason} value={reason}>{reasonLabels[reason]}</option>)}</select></label>
        <label>التفاصيل<textarea name="note" required maxLength={500} rows={3} placeholder="من غير أرقام حسابات أو بيانات شخصية" /></label>
        {check('التعديل مش هيتحسب غير لما حد تاني من الإدارة أو المالية يوافق عليه.')}<button className="primary" disabled={off || !confirmed}>إرسال للمراجعة</button></form>}</div>}</>;
}
