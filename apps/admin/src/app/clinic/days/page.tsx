'use client';
import { useCallback, useEffect, useState } from 'react';
import { msg } from '../../../l10n/text.mjs';
import { useI18n } from '../../../l10n/provider';
import { type Action, actionDone, actionLabels, canRestore, type DayRow, type DaysView, dayState, lineUp, localPhone, parseDays, parseQueue, type QueueRow, type QueueView, roundTheClock, sourceLabels, stateOf, takesBooking, toTell, visitLabels } from '../../clinic.mjs';
import { AskForm, useAsk } from '../../inline-ask';
import { showOpened } from '../../into-view';
import { accepted } from '../../management.mjs';
import RecoveryStatus from '../../recovery-status';
import SessionGate from '../../session-gate';
import { Badge, Empty, Icon, Refresh, RowOpen, Skeleton, TopBar } from '../../ui';
import { useRecovery } from '../../use-recovery';
import type { WebSession } from '../../web-session.mjs';
import AddPatient from '../add-patient';
import CloseDay from '../close-day';
import { useClinics } from '../use-clinics';

const clock = { hour: 'numeric', minute: '2-digit' } as const, longDay = { weekday: 'long', day: 'numeric', month: 'long' } as const;
/** «الأيام الجاية»: how full each day is, who is booked on it, and a booking for somebody who calls (docs/production/CLINICS.md). */
export default function Page() {
  return <SessionGate title={msg('الأيام الجاية')} roles={['MERCHANT']}>{(session, expired) => <Days session={session} expired={expired} />}</SessionGate>;
}

function Days({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, date, money } = useI18n(), desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain, asking = useAsk();
  const { clinics, clinicId, find, picker } = useClinics(session), [view, setView] = useState<DaysView | null>(null), [list, setList] = useState<QueueView | null>(null), [sheet, setSheet] = useState<'add' | 'close' | null>(null);
  const load = useCallback(async (id: string, day?: string) => {
    const [days, one] = await Promise.all([session.request(`clinics/${id}/days`), day ? session.request(`clinics/${id}/queue?day=${day}`) : null]);
    setView(parseDays(days)); setList(one ? parseQueue(one) : null);
  }, [session]);
  const first = useCallback(async () => { const id = await find(); if (id) await load(id); }, [find, load]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(first); }, [first]);
  if (!clinics || (clinicId && !view)) return <><RecoveryStatus {...desk} />{desk.busy && <Skeleton />}</>;
  if (!view) return <Empty icon="calendar" title={msg('مفيش عيادة على حسابك')}>{t('الإدارة بتضيفك على العيادة اللي بتشتغل فيها.')}</Empty>;

  const path = `clinics/${clinicId}`, reload = () => load(clinicId, list?.day), name = (day: string) => date(`${day}T12:00:00Z`, longDay), hours = (row: { opensAt: string | null; closesAt: string | null }) => roundTheClock(row) ? t('طول اليوم') : row.opensAt ? `${date(row.opensAt, clock)} – ${date(row.closesAt!, clock)}` : '—';
  const show = (day: string) => read(async () => { asking.close(); setList(parseQueue(await session.request(`${path}/queue?day=${day}`))); });
  const close = () => { setList(null); asking.close(); }, step = (row: QueueRow, action: Action) => desk.send(`${path}/appointments/${row.id}/${action}`, { expectedVersion: row.version }, t(actionDone[action]), reload);
  const day = list && view.days.find(row => row.day === list.day), line = list && lineUp(list), doctor = list?.role === 'DOCTOR';
  const booking = (row: QueueRow) => <li key={row.id}><span className="turn">{row.turnNumber}</span><span><strong>{row.name}</strong><small>{t(visitLabels[row.visitType])} • {money(row.pricePiasters)} • {t(sourceLabels[row.source])}</small>{row.status !== 'CONFIRMED' && <Badge tone={stateOf(row).tone}>{stateOf(row).text}</Badge>}</span>
    <span className="booking-steps">{row.status === 'REQUESTED' && <button type="button" className="outline" disabled={locked} onClick={() => step(row, 'confirm')}>{t(actionLabels.confirm)}</button>}{canRestore(row) && !list!.closed && <button type="button" className="outline" disabled={locked} onClick={() => step(row, 'restore')}>{t(actionLabels.restore)}</button>}
      {row.phone && <a className="button icon-button call" href={`tel:${localPhone(row.phone)}`} aria-label={t('كلّم {name}', { name: row.name })}><Icon name="phone" /></a>}
      {row.status !== 'CANCELLED' && <button type="button" className="icon-button" disabled={locked} aria-label={t('الغي حجز {name}', { name: row.name })} onClick={() => asking.open({ id: row.id, danger: true, label: t('هتلغي حجز {name}؟', { name: row.name }), submit: t('أيوه، الغي الحجز'), send: () => step(row, 'cancel') })}><Icon name="close" /></button>}</span>
    <AskForm asking={asking} id={row.id} busy={locked} /></li>;

  const panel = list && line && day && <aside ref={showOpened} className="side-panel" aria-labelledby="day" key={list.day}><header><h2 id="day">{name(list.day)}</h2><button type="button" className="icon-button" aria-label={t('قفل')} onClick={close}><Icon name="close" /></button></header>
    <p className="day-facts"><span>{hours(day)}</span><strong>{t('محجوز {booked} من {count}', { booked: day.booked, count: view.capacity })}</strong></p>
    {list.closed && <div className="queue-notice" data-tone="danger"><p><strong>{t('العيادة مقفولة اليوم ده.')}</strong>{list.closed.reason && <> {list.closed.reason}</>}</p>{doctor && <button type="button" disabled={locked} onClick={() => desk.send(`${path}/days/${list.day}/closure`, {}, t('اليوم اتفتح. اللي اتلغوا رجّعهم من القايمة.'), reload, 'DELETE')}>{t('افتح تاني')}</button>}</div>}
    {line.coming.length + line.cancelled.length === 0 ? !list.closed && <p className="muted">{t('لسه مفيش حجوزات.')}</p> : <ul className="booking-list">{line.coming.map(booking)}{line.cancelled.map(booking)}</ul>}
    {takesBooking(day, view) && list.isActive && list.takesPatients && <button type="button" className="primary" disabled={locked} onClick={() => setSheet('add')}><Icon name="userPlus" />{t('احجز في اليوم ده')}</button>}
    {doctor && !list.closed && day.opensAt && <button type="button" disabled={locked} onClick={() => setSheet('close')}><Icon name="ban" />{t('اقفل اليوم ده')}</button>}</aside>;
  const row = (one: DayRow) => { const state = dayState(one, view.capacity), open = list?.day === one.day;
    return <tr key={one.day} data-current={open || undefined}><td className="cell-wide"><strong>{name(one.day)}</strong></td><td data-label={t('المواعيد')}>{hours(one)}</td><td data-label={t('محجوز')}>{one.booked} <small>{t('من {count}', { count: view.capacity })}</small></td><td><Badge tone={state.tone}>{state.text}</Badge></td>
      <td className="cell-actions"><RowOpen open={open} label={t('حجوزات {day}', { day: name(one.day) })} disabled={locked} onClick={() => open ? close() : show(one.day)} /></td></tr>; };
  return <><TopBar>{picker(id => { setView(null); close(); read(() => load(id)); })}</TopBar><Refresh busy={locked} onClick={() => read(reload)} />
    {!sheet && <RecoveryStatus {...desk} />}
    {view.queueMode === 'WALK_IN' && <p className="quiet-note">{t('العيادة بأسبقية الحضور، فمفيش حجز لأيام جاية.')}</p>}
    <div className={panel ? 'with-panel' : undefined}><div className="table-card"><table className="data-table stack days-table"><caption className="visually-hidden">{t('الأيام الجاية')}</caption>
      <thead><tr><th scope="col">{t('اليوم')}</th><th scope="col">{t('المواعيد')}</th><th scope="col">{t('محجوز')}</th><th scope="col">{t('الحالة')}</th><th scope="col"><span className="visually-hidden">{t('التفاصيل')}</span></th></tr></thead><tbody>{view.days.map(row)}</tbody></table></div>{panel}</div>
    {sheet === 'add' && list && <AddPatient session={session} clinicId={clinicId} mode={view.queueMode} today={view.today} day={list.day} desk={desk} reload={reload} onClose={() => setSheet(null)} onExpired={expired} />}
    {sheet === 'close' && list && line && <CloseDay desk={desk} title={t('تقفل {day}؟', { day: name(list.day) })} submit={t('اقفل اليوم ده')} coming={toTell(line.coming)} onClose={() => setSheet(null)} send={reason => desk.send(`${path}/days/${list.day}/closure`, reason ? { reason } : {}, t('اليوم اتقفل.'), { done: () => setSheet(null), reload })} />}</>;
}
