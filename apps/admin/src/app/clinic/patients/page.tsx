'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { msg } from '../../../l10n/text.mjs';
import { useI18n } from '../../../l10n/provider';
import { ageText, localPhone, parseDays, parsePatient, parsePatients, parseQueue, type Patient, type PatientRow, type QueueMode, sexLabels, stateOf, takesBooking, visitText } from '../../clinic.mjs';
import { showOpened } from '../../into-view';
import { accepted } from '../../management.mjs';
import RecoveryStatus from '../../recovery-status';
import SessionGate from '../../session-gate';
import { Badge, Empty, Icon, Refresh, RowOpen, Skeleton, TopBar } from '../../ui';
import { useRecovery } from '../../use-recovery';
import type { WebSession } from '../../web-session.mjs';
import AddPatient from '../add-patient';
import { useClinics } from '../use-clinics';

const longDay = { weekday: 'long', day: 'numeric', month: 'long' } as const, shortDay = { day: 'numeric', month: 'long' } as const;
/** «المرضى»: who came to this clinic, and each one's visits. A visit is a day, a kind and a price; nothing medical is kept (docs/production/CLINICS.md). */
export default function Page() {
  return <SessionGate title={msg('المرضى')} roles={['MERCHANT']}>{(session, expired) => <Patients session={session} expired={expired} />}</SessionGate>;
}
type Booking = { mode: QueueMode; today: string; days: string[] };

function Patients({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, date, money } = useI18n(), desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const { clinics, clinicId, find, picker } = useClinics(session, true), [rows, setRows] = useState<PatientRow[] | null>(null), [next, setNext] = useState<number | null>(null), [typed, setTyped] = useState(''), [shown, setShown] = useState<Patient | null>(null), [booking, setBooking] = useState<Booking | null>(null), [full, setFull] = useState(false), asked = useRef(0);
  const load = useCallback(async (id: string, search: string, page = 0) => {
    // A slow answer never covers a later search.
    const turn = ++asked.current, found = parsePatients(await session.request(`clinics/${id}/patients/search`, { method: 'POST', body: { search, page } }));
    if (turn === asked.current) { setRows(old => page && old ? [...old, ...found.items] : found.items); setNext(found.nextPage); }
  }, [session]);
  const first = useCallback(async () => { const id = await find(); if (id) await load(id, ''); }, [find, load]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(first); }, [first]);
  const search = typed.trim(), before = useRef('');
  useEffect(() => { if (!clinicId || search === before.current) return; const timer = setTimeout(() => { before.current = search; read(() => load(clinicId, search)); }, 350); return () => clearTimeout(timer); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [search, clinicId, load]);
  if (clinics && !clinicId) return <Empty icon="people" title={msg('القسم ده للدكتور بس')} />;

  const close = () => { setShown(null); setFull(false); }, open = async (id: string) => { setFull(false); setShown(parsePatient(await session.request(`clinics/${clinicId}/patients/${id}`))); };
  const reload = async () => { await load(clinicId, search); if (shown) await open(shown.id); };
  // The days that take one more booking: today while the clinic works, then the days to come.
  const book = () => read(async () => {
    const [queue, ahead] = [parseQueue(await session.request(`clinics/${clinicId}/queue`)), parseDays(await session.request(`clinics/${clinicId}/days`))];
    const days = !queue.isActive || !queue.takesPatients ? [] : [...(queue.opensAt && !queue.closed && queue.counts.booked < queue.clinic.capacity ? [queue.today] : []), ...ahead.days.filter(row => takesBooking(row, ahead)).map(row => row.day)];
    setFull(!days.length); if (days.length) setBooking({ mode: queue.clinic.queueMode, today: queue.today, days });
  });
  const letter = (name: string) => <span className="avatar" aria-hidden="true">{[...name.replace(/^د\.\s*/, '').trim()][0] ?? ''}</span>, day = (value: string) => date(`${value}T12:00:00Z`, longDay);
  const again = (row: PatientRow) => row.followUp.allowed ? <Badge tone="warning">{t('لحد {date}', { date: date(`${row.followUp.until}T12:00:00Z`, shortDay) })}</Badge> : row.followUp.reason === 'NO_EXAM' ? <span className="muted">—</span> : <Badge>{row.followUp.reason === 'USED' ? msg('اتاخدت') : msg('خلصت')}</Badge>;

  const shownPhone = shown && (shown.ownPhone ?? shown.phone);
  const panel = shown && <aside ref={showOpened} className="side-panel" aria-labelledby="patient" key={shown.id}><header className="person">{letter(shown.name)}<span><h2 id="patient">{shown.name}</h2><small>{shown.age !== null && <>{t(ageText(shown.age))} • </>}{shown.sex && <>{t(sexLabels[shown.sex])} • </>}{shownPhone ? <bdi dir="ltr">{localPhone(shownPhone)}</bdi> : t('من غير موبايل')}</small></span>
      {shownPhone && <a className="button icon-button call" href={`tel:${localPhone(shownPhone)}`} aria-label={t('كلّم {name}', { name: shown.name })}><Icon name="phone" /></a>}<button type="button" className="icon-button" aria-label={t('قفل')} onClick={close}><Icon name="close" /></button></header>
    {shown.followUp.allowed && <div className="queue-notice" data-tone="warning"><p>{shown.followUp.pricePiasters ? t('الإعادة بـ{price} لحد {date}', { price: money(shown.followUp.pricePiasters), date: day(shown.followUp.until) }) : t('الإعادة مجانًا لحد {date}', { date: day(shown.followUp.until) })}</p></div>}
    <h3>{t('الزيارات')}</h3>{shown.visits.length === 0 ? <p className="muted">{t('لسه مفيش زيارات.')}</p> : <ul className="visit-list">{shown.visits.map(visit => <li key={visit.id}><span><strong>{day(visit.day)}</strong><small>{t(visitText(visit))}</small></span>{visit.status !== 'COMPLETED' && <Badge tone={stateOf({ status: visit.status, cancelledByClosure: false }).tone}>{stateOf({ status: visit.status, cancelledByClosure: false }).text}</Badge>}<b>{visit.pricePiasters ? money(visit.pricePiasters) : t('مجانًا')}{!!visit.fullPricePiasters && <> <small>{t('بدل {price}', { price: money(visit.fullPricePiasters) })}</small></>}</b></li>)}</ul>}
    {full && <p className="quiet-note" role="status">{t('مفيش يوم فاضي للحجز دلوقتي.')}</p>}
    {shown.phone && <button type="button" className="primary" disabled={locked} onClick={book}>{t('احجز دور')}</button>}</aside>;
  return <><TopBar>{picker(id => { setRows(null); close(); setTyped(''); before.current = ''; read(() => load(id, '')); }, locked)}<form className="topbar-search" role="search" onSubmit={event => event.preventDefault()}><label><Icon name="search" /><span className="visually-hidden">{t('اسم المريض أو موبايله')}</span><input type="search" value={typed} maxLength={60} autoComplete="off" placeholder={t('اسم أو موبايل…')} onChange={event => setTyped(event.target.value)} /></label></form></TopBar>
    <Refresh busy={locked} onClick={() => read(reload)} />{!booking && <RecoveryStatus {...desk} />}
    {!rows && desk.busy && <Skeleton />}
    {rows && !rows.length && (before.current ? <Empty icon="search" title={msg('مفيش مريض بالاسم أو الرقم ده')} /> : <Empty icon="people" title={msg('لسه مفيش مرضى')}>{t('أول مريض تضيفه في الدور هيظهر هنا.')}</Empty>)}
    <div className={panel ? 'with-panel' : undefined}>{!!rows?.length && <div className="patients"><div className="table-card"><table className="data-table stack patients-table"><caption className="visually-hidden">{t('المرضى')}</caption>
      <thead><tr><th scope="col">{t('المريض')}</th><th scope="col">{t('السن')}</th><th scope="col">{t('آخر زيارة')}</th><th scope="col">{t('الزيارات')}</th><th scope="col">{t('الإعادة')}</th><th scope="col"><span className="visually-hidden">{t('التفاصيل')}</span></th></tr></thead>
      <tbody>{rows.map(row => { const current = shown?.id === row.id; return <tr key={row.id} data-current={current || undefined}><td className="cell-wide"><span className="person">{letter(row.name)}<strong>{row.name}</strong></span></td><td data-label={t('السن')}>{row.age ?? '—'}</td><td data-label={t('آخر زيارة')}>{row.lastVisit ? date(`${row.lastVisit}T12:00:00Z`, shortDay) : '—'}</td><td data-label={t('الزيارات')}>{row.visits || t('أول مرة')}</td><td data-label={t('الإعادة')}>{again(row)}</td>
        <td className="cell-actions"><RowOpen open={current} label={t('زيارات {name}', { name: row.name })} disabled={locked} onClick={() => current ? close() : read(() => open(row.id))} /></td></tr>; })}</tbody></table></div>
      {next !== null && <button type="button" disabled={locked} onClick={() => read(() => load(clinicId, search, next))}>{t('عرض أكتر')}</button>}</div>}{panel}</div>
    {booking && shown && <AddPatient session={session} clinicId={clinicId} mode={booking.mode} today={booking.today} day={booking.days[0]} days={booking.days} start={{ phone: shown.phone, patientId: shown.id }} desk={desk} reload={reload} onClose={() => setBooking(null)} onExpired={expired} />}</>;
}
