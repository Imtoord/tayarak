'use client';
import { useT } from '../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import { type ClosureRow, type HoursView, type ScheduleForm, closureBody, maxPerDay, openLine, parseHours, scheduleBody, scheduleForm, weekdayNames, weekdayOrder, cairoField, cairoText } from '../branch-hours.mjs';
import { accepted, type Branch, parseVendors } from '../management.mjs';
import RecoveryStatus from '../recovery-status';
import { Badge, Icon } from '../ui';
import { useRecovery } from '../use-recovery';
import { ApiError, type WebSession } from '../web-session.mjs';

/** Weekly opening hours, holidays and temporary closures of each branch. Orders already taken are not touched by any of it. */
export default function Hours({ session, expired , expanded = false }: { session: WebSession; expired: () => void; expanded?: boolean }) {
  const t = useT();
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [branches, setBranches] = useState<Branch[]>([]), [views, setViews] = useState<Record<string, HoursView>>({}), [forms, setForms] = useState<Record<string, ScheduleForm>>({});
  const [closing, setClosing] = useState<Record<string, { startsAt: string; endsAt: string; reason: string }>>({}), [problem, setProblem] = useState('');
  const load = useCallback(async () => {
    const all: Branch[] = [];
    for (let cursor = ''; ;) { const page = parseVendors(await session.request(`vendors${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`)); all.push(...page.flatMap(vendor => vendor.branches)); if (page.length < 50) break; cursor = page[page.length - 1].id; }
    const next: Record<string, HoursView> = {};
    for (const branch of all) next[branch.id] = parseHours(await session.request(`branches/${branch.id}/hours`));
    setBranches(all); setViews(next); setForms(Object.fromEntries(all.map(branch => [branch.id, scheduleForm(next[branch.id].intervals)])));
  }, [session]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(load); }, [load]);
  const attempt = (action: () => void) => { setProblem(''); try { action(); } catch (error) { setProblem(error instanceof ApiError ? error.message : t('البيانات مش صحيحة.')); } };
  const setRow = (id: string, day: number, index: number, key: 'open' | 'close', value: string) => setForms(all => ({ ...all, [id]: { ...all[id], [day]: all[id][day].map((row, i) => i === index ? { ...row, [key]: value } : row) } }));
  const addRow = (id: string, day: number) => setForms(all => ({ ...all, [id]: { ...all[id], [day]: [...all[id][day], { open: '', close: '' }] } }));
  const dropRow = (id: string, day: number, index: number) => setForms(all => ({ ...all, [id]: { ...all[id], [day]: all[id][day].filter((_, i) => i !== index) } }));
  /** One day is written, and the rest of the week opens and closes with it. */
  const copyDay = (id: string, day: number) => setForms(all => ({ ...all, [id]: Object.fromEntries(weekdayOrder.map(other => [other, all[id][day].map(row => ({ ...row }))])) }));
  const save = (branch: Branch) => attempt(() => desk.send(`branches/${branch.id}/hours`, scheduleBody(forms[branch.id], views[branch.id].version), t('مواعيد الفرع اتحفظت.'), load, 'PUT'));
  const addClosure = (branch: Branch) => attempt(() => { const body = closureBody(closing[branch.id] ?? { startsAt: '', endsAt: '', reason: '' }); desk.send(`branches/${branch.id}/closures`, body, t('القفل اتسجل.'), { done: () => setClosing(({ [branch.id]: _, ...others }) => others), reload: load }); });
  const removeClosure = (branch: Branch, row: ClosureRow) => desk.send(`branches/${branch.id}/closures/${row.id}`, {}, t('القفل اتشال.'), load, 'DELETE');
  return <details className="panel opening" open={expanded || undefined}><summary>{t('مواعيد الفتح والإجازات')}{Object.values(views).some(view => !view.openNow) && <> • {t('في فرع مقفول دلوقتي')}</>}</summary><RecoveryStatus {...desk} />
    {problem && <p role="alert" className="portal-error">{t(problem)}</p>}
    <p className="small-note">{t('المواعيد بتوقيت القاهرة. لو ما حطيتش مواعيد، الفرع بيفضل فاتح طول ما هو مفتوح من زر الفتح والقفل. الطلبات اللي اتقبلت قبل القفل بتكمل عادي.')}</p>
    <ul className="branch-list">{branches.map(branch => { const view = views[branch.id], form = forms[branch.id]; if (!view || !form) return null; const current = closing[branch.id];
      return <li key={branch.id}><div><strong>{branch.label}</strong><span>{t(openLine(view))}</span></div><Badge tone={view.openNow ? 'success' : 'neutral'}>{view.openNow ? t('فاتح') : t('مقفول')}</Badge>
        <fieldset className="edit-form" disabled={locked}><legend>{t('المواعيد الأسبوعية')}</legend>
          {weekdayOrder.map(day => <div className="day-row" key={day} role="group" aria-label={t(weekdayNames[day])}><strong>{t(weekdayNames[day])}</strong><div className="day-times">{form[day].length === 0 && <span>{t('مقفول')}</span>}
            {form[day].map((row, index) => <span className="time-pair" key={index}><label><span className="pair-word">{t('من')}</span><input value={row.open} onChange={event => setRow(branch.id, day, index, 'open', event.target.value)} inputMode="numeric" dir="ltr" placeholder="10:00" maxLength={5} aria-label={t('{day} فتح {n}', { day: t(weekdayNames[day]), n: index + 1 })} /></label>
              <label><span className="pair-word">{t('لحد')}</span><input value={row.close} onChange={event => setRow(branch.id, day, index, 'close', event.target.value)} inputMode="numeric" dir="ltr" placeholder="22:00" maxLength={5} aria-label={t('{day} قفل {n}', { day: t(weekdayNames[day]), n: index + 1 })} /></label>
              <button type="button" className="icon-button" aria-label={t('شيل فترة {day} {n}', { day: t(weekdayNames[day]), n: index + 1 })} onClick={() => dropRow(branch.id, day, index)}><Icon name="close" /></button></span>)}</div>
            {form[day].length < maxPerDay && <button type="button" className="icon-button" aria-label={t('ضيف فترة {day}', { day: t(weekdayNames[day]) })} onClick={() => addRow(branch.id, day)}><Icon name="plus" /></button>}</div>)}
          <p className="small-note">{t('اكتب الوقت زي 10:30، ولنهاية اليوم اكتب 24:00. للشغل بعد نص الليل ضيف فترة في اليوم اللي بعده.')}</p>
          <div className="button-row"><button className="primary" type="button" onClick={() => save(branch)}>{t('حفظ المواعيد')}</button>
            {form[weekdayOrder[0]].length > 0 && <button type="button" onClick={() => copyDay(branch.id, weekdayOrder[0])}>{t('كرّر مواعيد {day} على كل الأيام', { day: t(weekdayNames[weekdayOrder[0]]) })}</button>}</div></fieldset>
        <fieldset className="edit-form" disabled={locked}><legend>{t('الإجازات والقفل المؤقت')}</legend>
          {view.closures.length === 0 ? <p>{t('مفيش قفل متسجل.')}</p> : <ul>{view.closures.map(row => <li key={row.id}><span>{t('من {from} لحد {to}', { from: cairoText(row.startsAt), to: cairoText(row.endsAt) })} • {row.reason}</span><button type="button" aria-label={t('شيل قفل {reason}', { reason: row.reason })} onClick={() => removeClosure(branch, row)}>{t('شيل')}</button></li>)}</ul>}
          {!current ? <button type="button" onClick={() => setClosing(all => ({ ...all, [branch.id]: { startsAt: cairoField(new Date()), endsAt: cairoField(new Date(Date.now() + 86_400_000)), reason: '' } }))}>{t('ضيف إجازة أو قفل مؤقت')}</button>
          : <div className="button-row"><label>{t('من')}<input type="datetime-local" value={current.startsAt} onChange={event => setClosing(all => ({ ...all, [branch.id]: { ...current, startsAt: event.target.value } }))} dir="ltr" /></label>
            <label>{t('لحد')}<input type="datetime-local" value={current.endsAt} onChange={event => setClosing(all => ({ ...all, [branch.id]: { ...current, endsAt: event.target.value } }))} dir="ltr" /></label>
            <label>{t('السبب')}<input value={current.reason} maxLength={200} onChange={event => setClosing(all => ({ ...all, [branch.id]: { ...current, reason: event.target.value } }))} /></label>
            <button type="button" className="primary" onClick={() => addClosure(branch)}>{t('سجّل القفل')}</button><button type="button" onClick={() => setClosing(({ [branch.id]: _, ...others }) => others)}>{t('إلغاء')}</button></div>}</fieldset></li>; })}</ul></details>;
}
