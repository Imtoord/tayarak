'use client';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { msg } from '../../../l10n/text.mjs';
import { useI18n } from '../../../l10n/provider';
import { localPhone, sourceLabels, visitLabels } from '../../clinic.mjs';
import { type Complaint, complaintReasons, type ComplaintRow, type ComplaintView, complaintViews, parseComplaint, parseComplaints, stepText } from '../../clinics.mjs';
import { agoText } from '../../lengths.mjs';
import { accepted } from '../../management.mjs';
import RecoveryStatus from '../../recovery-status';
import RegionScope from '../../region-scope';
import SessionGate from '../../session-gate';
import { Badge, Empty, Icon, Refresh, RowOpen, Segments, Skeleton } from '../../ui';
import { useRecovery } from '../../use-recovery';
import type { WebSession } from '../../web-session.mjs';
import ClinicTabs from '../tabs';

/** «شكاوى العيادات»: what happened at the visit, step by step, with the patient hidden until somebody writes why they need the name. */
export default function Page() {
  return <SessionGate title={msg('شكاوى العيادات')} roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <Complaints session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>;
}
function Complaints({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const { t, date, money } = useI18n(), desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [view, setView] = useState<ComplaintView>('OPEN'), [rows, setRows] = useState<ComplaintRow[] | null>(null), [open, setOpen] = useState<number | null>(null), [shown, setShown] = useState<Complaint | null>(null), [patient, setPatient] = useState<{ patientName: string; patientPhone: string } | null>(null), [answering, setAnswering] = useState(false), [why, setWhy] = useState(''), [reply, setReply] = useState('');
  const load = useCallback(async (next: ComplaintView) => { const items = parseComplaints(await session.request(`admin/regions/${encodeURIComponent(region)}/clinic-complaints?view=${next}`)); setRows(items); if (next === 'OPEN') setOpen(items.length); }, [session, region]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(() => load('OPEN')); }, [load]);
  const close = () => { setShown(null); setPatient(null); setAnswering(false); setWhy(''); setReply(''); };
  const choose = (next: ComplaintView) => { setView(next); setRows(null); close(); read(() => load(next)); };
  const look = (id: string) => read(async () => { close(); setShown(parseComplaint(await session.request(`admin/clinic-complaints/${id}`))); });
  const reveal = (event: FormEvent) => { event.preventDefault(); desk.once(async () => setPatient(await session.request(`admin/clinic-complaints/${shown!.id}/reveal`, { method: 'POST', body: { reason: why.trim() } }))); };
  const answer = (event: FormEvent) => { event.preventDefault(); desk.send(`admin/clinic-complaints/${shown!.id}/answer`, { answer: reply.trim() }, t('الرد وصل للمريض.'), { done: close, reload: () => load(view) }); };

  const panel = shown && <aside className="side-panel" aria-labelledby="complaint"><header><h2 id="complaint"><bdi dir="ltr">{shown.code}</bdi></h2><Badge tone={shown.answeredAt ? 'success' : 'warning'}>{shown.answeredAt ? t('اترد عليها') : t('مفتوحة')}</Badge><button type="button" className="icon-button" aria-label={t('قفل')} onClick={close}><Icon name="close" /></button></header>
    <p className="quiet-note">{shown.body ?? t(complaintReasons[shown.reason])}</p>
    <dl className="finance-balances"><div><dt>{t('العيادة')}</dt><dd>{shown.clinic.doctorName}</dd></div>{shown.clinic.phone && <div><dt>{t('تليفون العيادة')}</dt><dd><a href={`tel:${shown.clinic.phone}`} dir="ltr">{localPhone(shown.clinic.phone)}</a></dd></div>}
      <div><dt>{t('المريض')}</dt><dd>{patient?.patientName ?? shown.patientName}</dd></div><div><dt>{t('الموبايل')}</dt><dd>{patient ? <a href={`tel:${patient.patientPhone}`} dir="ltr">{localPhone(patient.patientPhone)}</a> : shown.patientPhone}</dd></div>
      <div><dt>{t('الدور')}</dt><dd>{t('رقم {turn}', { turn: shown.turnNumber })}</dd></div><div><dt>{t('الزيارة')}</dt><dd>{t(visitLabels[shown.visitType])} • {money(shown.pricePiasters)}</dd></div><div><dt>{t('الحجز')}</dt><dd>{t(sourceLabels[shown.source])} • {date(`${shown.day}T12:00:00Z`, { day: 'numeric', month: 'long' })}</dd></div></dl>
    <h3>{t('اللي حصل')}</h3><ol className="visit-steps">{shown.history.map((row, index) => <li key={index}><time dateTime={row.at}>{date(row.at, 'time')}</time><span>{t(stepText(row))}</span></li>)}</ol>
    {shown.answer && <><h3>{t('ردنا')}</h3><p className="quiet-note">{shown.answer}</p></>}
    {!patient && <form className="reveal-form" onSubmit={reveal}><label>{t('سبب فتح بيانات المريض')}<input value={why} onChange={event => setWhy(event.target.value)} required minLength={5} maxLength={300} autoComplete="off" placeholder={t('هكلّمه أفهم اللي حصل')} /></label><button className="outline" disabled={locked || why.trim().length < 5}><Icon name="lock" />{t('افتح البيانات (بيتسجل باسمك)')}</button></form>}
    {!shown.answeredAt && (answering ? <form className="reveal-form" onSubmit={answer}><label>{t('الرد، وهيوصل للمريض في التطبيق')}<textarea value={reply} onChange={event => setReply(event.target.value)} rows={3} required minLength={2} maxLength={1000} /></label><div className="button-row"><button className="primary" disabled={locked || reply.trim().length < 2}>{t('ابعت الرد')}</button><button type="button" disabled={locked} onClick={() => setAnswering(false)}>{t('رجوع')}</button></div></form>
      : <button type="button" className="primary" disabled={locked} onClick={() => setAnswering(true)}>{t('رد على الشكوى')}</button>)}</aside>;
  const age = (at: string) => t(agoText(Math.max(1, Math.round((Date.now() - Date.parse(at)) / 1000))));
  return <><Refresh busy={desk.busy} onClick={() => read(() => load(view))} /><div className="filter-row"><ClinicTabs complaints={open} /><Segments label={msg('الشكاوى')} value={view} options={complaintViews} disabled={desk.busy} onChange={choose} /></div>
    <RecoveryStatus {...desk} />
    {!rows && desk.busy && <Skeleton />}
    {rows && !rows.length && <Empty icon="chat" title={view === 'OPEN' ? msg('مفيش شكاوى مستنية رد') : msg('لسه مفيش شكاوى اترد عليها')} />}
    <div className={panel ? 'with-panel' : undefined}>{!!rows?.length && <div className="table-card"><table className="data-table stack"><caption className="visually-hidden">{t('الشكاوى')}</caption>
      <thead><tr><th scope="col">{t('الحجز')}</th><th scope="col">{t('العيادة')}</th><th scope="col">{t('الشكوى')}</th><th scope="col">{t('الوقت')}</th><th scope="col"><span className="visually-hidden">{t('التفاصيل')}</span></th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.id} data-current={shown?.id === row.id || undefined}><td><strong><bdi dir="ltr">{row.code}</bdi></strong></td><td>{row.doctorName}</td><td>{t(complaintReasons[row.reason])}</td><td>{row.answeredAt ? date(row.answeredAt, { day: 'numeric', month: 'long' }) : age(row.createdAt)}</td>
        <td className="cell-actions"><RowOpen open={shown?.id === row.id} label={t('تفاصيل {code}', { code: row.code })} disabled={locked} onClick={() => shown?.id === row.id ? close() : look(row.id)} /></td></tr>)}</tbody></table></div>}{panel}</div></>;
}
