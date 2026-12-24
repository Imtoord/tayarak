'use client';
import { keepArabic } from '../../l10n/text.mjs';
import { useT } from '../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import { type ClosureRow, type HoursView, type ScheduleForm, closureBody, fullTime, maxPerDay, openLine, parseHours, scheduleBody, scheduleForm, weekdayNames, weekdayOrder, cairoField, cairoText } from '../branch-hours.mjs';
import { accepted, type Branch, parseVendors } from '../management.mjs';
import RecoveryStatus from '../recovery-status';
import { Badge, Icon } from '../ui';
import { useRecovery } from '../use-recovery';
import { ApiError, type WebSession } from '../web-session.mjs';

/** The week of a branch in the editor: its rows, the version of the hours they started from, and whether they still wait to be saved. */
type Week = { rows: ScheduleForm; version: number; typed: boolean };

/**
 * Weekly opening hours, holidays and temporary closures of each branch. Orders already taken are not touched by any of it.
 * [changed] is told when a week or a closure was recorded.
 */
export default function Hours({ session, expired , expanded = false, changed }: { session: WebSession; expired: () => void; expanded?: boolean; changed?: () => void }) {
  const t = useT();
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [branches, setBranches] = useState<Branch[]>([]), [views, setViews] = useState<Record<string, HoursView>>({}), [weeks, setWeeks] = useState<Record<string, Week>>({});
  const [closing, setClosing] = useState<Record<string, { startsAt: string; endsAt: string; reason: string }>>({}), [problem, setProblem] = useState('');
  /** Where the last answer is drawn: beside the button that was pressed, '' for the first read (the top), null for nowhere. */
  const [place, setPlace] = useState<string | null>('');
  /** Whether the week that was sent last had typed rows, which stay on the screen when it is refused. */
  const [kept, setKept] = useState(false);
  /**
   * Typed rows stay on the screen, with the version they started from, so hours changed elsewhere are not saved over
   * unseen. Only [answered], the branch whose week was just sent, goes on from the version the service holds now.
   */
  const load = useCallback(async (answered?: string) => {
    const all: Branch[] = [];
    for (let cursor = ''; ;) { const page = parseVendors(await session.request(`vendors${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`)); all.push(...page.flatMap(vendor => vendor.branches)); if (page.length < 50) break; cursor = page[page.length - 1].id; }
    const next: Record<string, HoursView> = {};
    for (const branch of all) next[branch.id] = parseHours(await session.request(`branches/${branch.id}/hours`));
    setBranches(all); setViews(next);
    setWeeks(mine => Object.fromEntries(all.map(({ id }) => { const { version, intervals } = next[id], own = mine[id]; return [id, own?.typed ? { ...own, version: id === answered ? version : own.version } : { rows: scheduleForm(intervals), version, typed: false }]; })));
  }, [session]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(load); }, [load]);
  const attempt = (where: string, action: () => void) => { setPlace(where); setProblem(''); try { action(); } catch (error) { setProblem(error instanceof ApiError ? error.message : t('البيانات مش صحيحة.')); } };
  const edit = (id: string, change: (rows: ScheduleForm) => ScheduleForm) => setWeeks(all => ({ ...all, [id]: { ...all[id], rows: change(all[id].rows), typed: true } }));
  const setRow = (id: string, day: number, index: number, key: 'open' | 'close', value: string) => edit(id, rows => ({ ...rows, [day]: rows[day].map((row, i) => i === index ? { ...row, [key]: value } : row) }));
  /**
   * A phone shows the number pad for a time. One that can be read is shown in full once the person leaves its field, so they
   * see what was understood. maxLength leaves room for «10:30 م», which is refused as it was typed and not cut to the morning.
   */
  const leave = (id: string, day: number, index: number, key: 'open' | 'close', value: string) => { const full = fullTime(value); if (full !== value) setRow(id, day, index, key, full); };
  const addRow = (id: string, day: number) => edit(id, rows => ({ ...rows, [day]: [...rows[day], { open: '', close: '' }] }));
  const dropRow = (id: string, day: number, index: number) => edit(id, rows => ({ ...rows, [day]: rows[day].filter((_, i) => i !== index) }));
  /** One day is written, and the rest of the week opens and closes with it. */
  const copyDay = (id: string, day: number) => edit(id, rows => Object.fromEntries(weekdayOrder.map(other => [other, rows[day].map(row => ({ ...row }))])));
  // The service counts one version for each saved week, so the next save fits even when the read after this one fails.
  const save = (branch: Branch) => attempt(`${branch.id}/hours`, () => { const { rows, version, typed } = weeks[branch.id]; setKept(typed); desk.send(`branches/${branch.id}/hours`, scheduleBody(rows, version), t('مواعيد الفرع اتحفظت.'), { done: () => { setWeeks(all => ({ ...all, [branch.id]: { ...all[branch.id], version: version + 1, typed: false } })); changed?.(); }, reload: () => load(branch.id) }, 'PUT'); });
  /** Opens the closure form of a branch, or puts it away, and the last answer about its closures leaves the screen. */
  const setClosure = (id: string, form?: { startsAt: string; endsAt: string; reason: string }) => { if (place === `${id}/closures`) setPlace(null); setClosing(({ [id]: _, ...others }) => form ? { ...others, [id]: form } : others); };
  const addClosure = (branch: Branch) => attempt(`${branch.id}/closures`, () => { const body = closureBody(closing[branch.id] ?? { startsAt: '', endsAt: '', reason: '' }); desk.send(`branches/${branch.id}/closures`, body, t('القفل اتسجل.'), { done: () => { setClosing(({ [branch.id]: _, ...others }) => others); changed?.(); }, reload: load }); });
  const removeClosure = (branch: Branch, row: ClosureRow) => attempt(`${branch.id}/closures`, () => desk.send(`branches/${branch.id}/closures/${row.id}`, {}, t('القفل اتشال.'), { done: () => changed?.(), reload: load }, 'DELETE'));
  // A typed week is still there after a refusal, so the usual words, which ask to refresh first, do not fit it.
  const error = problem || (kept && place?.endsWith('/hours') && desk.error.startsWith(keepArabic('البيانات اتغيّرت')) ? t('مواعيد الفرع ده اتغيّرت من مكان تاني. اللي كتبته لسه هنا، راجعه واحفظ تاني.') : desk.error);
  const answer = (where: string, done = desk.done) => place === where && <RecoveryStatus {...desk} error={error} done={problem ? '' : done} />;
  return <details className="panel opening" open={expanded || undefined}><summary>{t('مواعيد الفتح والإجازات')}{Object.values(views).some(view => !view.openNow) && <> • {t('في فرع مقفول دلوقتي')}</>}</summary>{answer('')}
    <p className="small-note">{t('المواعيد بتوقيت القاهرة. لو ما حطيتش مواعيد، الفرع بيفضل فاتح طول ما هو مفتوح من زر الفتح والقفل. الطلبات اللي اتقبلت قبل القفل بتكمل عادي.')}</p>
    <ul className="branch-list">{branches.map(branch => { const view = views[branch.id], week = weeks[branch.id]; if (!view || !week) return null; const form = week.rows, current = closing[branch.id];
      return <li key={branch.id}><div><strong>{branch.label}</strong><span>{t(openLine(view))}</span></div><Badge tone={view.openNow ? 'success' : 'neutral'}>{view.openNow ? t('فاتح') : t('مقفول')}</Badge>
        {/* Each control is locked by itself, not its whole group: the button that confirms a lost step is drawn inside the group. */}
        <fieldset className="edit-form"><legend>{t('المواعيد الأسبوعية')}</legend>
          {/* A day is shut only beside days with hours: a branch without any is open by its switch alone. */}
          {weekdayOrder.map(day => <div className="day-row" key={day} role="group" aria-label={t(weekdayNames[day])}><strong>{t(weekdayNames[day])}</strong><div className="day-times">{form[day].length === 0 && <span>{weekdayOrder.some(other => form[other].length > 0) ? t('مقفول') : t('من غير مواعيد')}</span>}
            {form[day].map((row, index) => <span className="time-pair" key={index}><label><span className="pair-word">{t('من')}</span><input value={row.open} disabled={locked} onChange={event => setRow(branch.id, day, index, 'open', event.target.value)} onBlur={event => leave(branch.id, day, index, 'open', event.target.value)} inputMode="numeric" dir="ltr" placeholder="10:00" maxLength={12} aria-label={t('{day} فتح {n}', { day: t(weekdayNames[day]), n: index + 1 })} /></label>
              <label><span className="pair-word">{t('لحد')}</span><input value={row.close} disabled={locked} onChange={event => setRow(branch.id, day, index, 'close', event.target.value)} onBlur={event => leave(branch.id, day, index, 'close', event.target.value)} inputMode="numeric" dir="ltr" placeholder="22:00" maxLength={12} aria-label={t('{day} قفل {n}', { day: t(weekdayNames[day]), n: index + 1 })} /></label>
              <button type="button" className="icon-button" disabled={locked} aria-label={t('شيل فترة {day} {n}', { day: t(weekdayNames[day]), n: index + 1 })} onClick={() => dropRow(branch.id, day, index)}><Icon name="close" /></button></span>)}</div>
            {form[day].length < maxPerDay && <button type="button" className="icon-button" disabled={locked} aria-label={t('ضيف فترة {day}', { day: t(weekdayNames[day]) })} onClick={() => addRow(branch.id, day)}><Icon name="plus" /></button>}</div>)}
          <p className="small-note">{t('اكتب الوقت بالأرقام، زي 10 أو 2230، ولنهاية اليوم اكتب 24. للشغل بعد نص الليل ضيف فترة في اليوم اللي بعده.')}</p>
          {answer(`${branch.id}/hours`, week.typed ? '' : desk.done)}
          <div className="button-row"><button className="primary" type="button" disabled={locked} onClick={() => save(branch)}>{t('حفظ المواعيد')}</button>
            {form[weekdayOrder[0]].length > 0 && <button type="button" disabled={locked} onClick={() => copyDay(branch.id, weekdayOrder[0])}>{t('كرّر مواعيد {day} على كل الأيام', { day: t(weekdayNames[weekdayOrder[0]]) })}</button>}</div></fieldset>
        <fieldset className="edit-form"><legend>{t('الإجازات والقفل المؤقت')}</legend>
          {view.closures.length === 0 ? <p>{t('مفيش قفل متسجل.')}</p> : <ul>{view.closures.map(row => <li key={row.id}><span>{t('من {from} لحد {to}', { from: cairoText(row.startsAt), to: cairoText(row.endsAt) })} • {row.reason}</span><button type="button" disabled={locked} aria-label={t('شيل قفل {reason}', { reason: row.reason })} onClick={() => removeClosure(branch, row)}>{t('شيل')}</button></li>)}</ul>}
          {current && <div className="button-row"><label>{t('من')}<input type="datetime-local" value={current.startsAt} disabled={locked} onChange={event => setClosing(all => ({ ...all, [branch.id]: { ...current, startsAt: event.target.value } }))} dir="ltr" /></label>
            <label>{t('لحد')}<input type="datetime-local" value={current.endsAt} disabled={locked} onChange={event => setClosing(all => ({ ...all, [branch.id]: { ...current, endsAt: event.target.value } }))} dir="ltr" /></label>
            <label>{t('السبب')}<input value={current.reason} disabled={locked} maxLength={200} onChange={event => setClosing(all => ({ ...all, [branch.id]: { ...current, reason: event.target.value } }))} /></label></div>}
          {answer(`${branch.id}/closures`)}
          {!current ? <button type="button" disabled={locked} onClick={() => setClosure(branch.id, { startsAt: cairoField(new Date()), endsAt: cairoField(new Date(Date.now() + 86_400_000)), reason: '' })}>{t('ضيف إجازة أو قفل مؤقت')}</button>
          : <div className="button-row"><button type="button" className="primary" disabled={locked} onClick={() => addClosure(branch)}>{t('سجّل القفل')}</button><button type="button" disabled={locked} onClick={() => setClosure(branch.id)}>{t('إلغاء')}</button></div>}</fieldset></li>; })}</ul></details>;
}
