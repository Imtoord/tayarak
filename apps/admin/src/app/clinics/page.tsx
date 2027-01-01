'use client';
import { Fragment, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { msg } from '../../l10n/text.mjs';
import { useI18n } from '../../l10n/provider';
import { localPhone } from '../clinic.mjs';
import { type AdminClinic, clinicBody, type ClinicDoctor, type ClinicsPage, findClinics, parseClinics, pounds, specialtyOf, stateOf } from '../clinics.mjs';
import EditForm from '../edit-form';
import Invitation from '../invitation';
import { accepted } from '../management.mjs';
import { pictureSrc } from '../picture.mjs';
import PlacePicker from '../place-picker';
import RecoveryStatus from '../recovery-status';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { Badge, Empty, Icon, Refresh, RowOpen, Skeleton, Switch, TopBar } from '../ui';
import { useRecovery } from '../use-recovery';
import type { WebSession } from '../web-session.mjs';
import { ClinicFields, Mark, PictureField } from './clinic-fields';
import ClinicTabs from './tabs';

/** «العيادات»: every clinic of the region today, and its switch (docs/production/CLINICS.md). */
export default function Page() {
  return <SessionGate title={msg('العيادات')} roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <Clinics session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>;
}

function Clinics({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const { t, date } = useI18n(), desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [page, setPage] = useState<ClinicsPage | null>(null), [find, setFind] = useState(''), [opened, setOpened] = useState(''), [editing, setEditing] = useState(false), [code, setCode] = useState<{ name: string; value: string | null } | null>(null), [problem, setProblem] = useState('');
  const load = useCallback(async () => setPage(parseClinics(await session.request(`admin/regions/${encodeURIComponent(region)}/clinics`))), [session, region]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(load); }, [load]);
  const open = (id: string) => { setOpened(id); setEditing(false); setCode(null); setProblem(''); };
  const turn = (row: AdminClinic, isActive: boolean) => desk.send(`admin/clinics/${row.id}/switch`, { isActive }, isActive ? t('عيادة {name} ظهرت للعملاء، والحجز اتفتح.', { name: row.doctorName }) : t('عيادة {name} وقفت حجوزات جديدة. اللي محجوز هيكمّل دوره.', { name: row.doctorName }), load);
  // A code is shown this once, so the page waits for it itself.
  const issue = (row: AdminClinic, doctor: ClinicDoctor) => desk.once(async () => { setCode(null); const made = await session.request<{ emailed: boolean; setupCode?: string }>(`admin/clinics/${row.id}/doctors/${doctor.id}/code`, { method: 'POST', body: {} }); setCode({ name: doctor.displayName, value: made.setupCode ?? null }); });
  const picture = async (row: AdminClinic, prepare: () => Promise<Blob>) => { setProblem(''); try { await desk.sendPicture(`admin/clinics/${row.id}/image`, prepare, t('الصورة ظهرت للعملاء.'), load); } catch (error) { setProblem(error instanceof Error ? error.message : msg('الصورة مااتفتحتش.')); } };

  const details = (row: AdminClinic) => <div className="clinic-details">
    <div className="clinic-facts"><PictureField src={pictureSrc(row.image?.thumbUrl)} name={row.doctorName} busy={locked} onPicture={prepare => void picture(row, prepare)} onRemove={() => desk.send(`admin/clinics/${row.id}/image`, {}, t('الصورة اتشالت.'), load, 'DELETE')} />
      <p>{row.title && <strong>{row.title}</strong>}<span>{row.addressText}</span>{row.phone && <a href={`tel:${row.phone}`} dir="ltr">{localPhone(row.phone)}</a>}</p>
      {!editing && <button type="button" disabled={locked} onClick={() => { setCode(null); setEditing(true); }}><Icon name="edit" />{t('عدّل البيانات')}</button>}</div>
    {problem && <p role="alert" className="portal-error">{t(problem)}</p>}
    {!row.ready && <p className="quiet-note">{t('الدكتور لسه ما حطش الأسعار والمواعيد. أول ما يحفظهم تقدر تشغّل العيادة.')}</p>}
    {editing ? <EditForm submit={msg('احفظ التعديل')} busy={locked} reason="" onCancel={() => setEditing(false)} onSave={values => desk.send(`admin/clinics/${row.id}`, { ...clinicBody(values), expectedVersion: row.version }, t('بيانات العيادة اتحفظت.'), { done: () => setEditing(false), reload: load }, 'PATCH')}>
      <ClinicFields clinic={row} /><label className="wide">{t('العنوان')}<input name="addressText" defaultValue={row.addressText} required maxLength={200} autoComplete="off" /></label>
      <PlacePicker session={session} regionId={region} saved={row.latitude === null ? null : { lat: Number(row.latitude), lng: Number(row.longitude) }} kind="clinic" /></EditForm>
      : <><h3>{t('حساب الدكتور')}</h3><ul className="clinic-doctors">{row.doctors.map(doctor => <li key={doctor.id}><span><strong>{doctor.displayName}</strong><bdi dir="ltr">{localPhone(doctor.phone)}</bdi></span><Badge tone={doctor.activated ? 'success' : 'warning'}>{doctor.activated ? t('بيدخل بكلمة مروره') : t('لسه ما فعّلش حسابه')}</Badge>
        <button type="button" className="outline" disabled={locked} onClick={() => issue(row, doctor)}>{doctor.activated ? t('كود كلمة مرور جديدة') : t('كود التفعيل')}</button></li>)}</ul>
        {code && (code.value === null ? <p role="status" className="portal-success">{t('الكود اتبعت على إيميل {name}.', { name: code.name })}</p> : <Invitation name={code.name} code={code.value} onClose={() => setCode(null)} />)}</>}</div>;

  const rows = page ? findClinics(page.items, find) : [], totals = page?.totals;
  return <><Refresh busy={desk.busy} onClick={() => read(load)} /><TopBar><Link className="button primary" href="/clinics/new"><Icon name="plus" /><span className="label">{t('عيادة جديدة')}</span></Link></TopBar>
    <RecoveryStatus {...desk} />
    {!page && desk.busy && <Skeleton />}
    {totals && <section className="kpis" aria-label={t('أرقام العيادات')}><article className="kpi"><span>{t('عيادات شغالة')}</span><strong>{totals.active} <small>{t('من {total}', { total: totals.clinics })}</small></strong></article><article className="kpi"><span>{t('فتحت الدور النهارده')}</span><strong>{totals.startedToday}</strong></article>
      <article className="kpi"><span>{t('حجوزات النهارده')}</span><strong>{totals.bookedToday}</strong></article><article className="kpi"><span>{t('منها من طيارك')}</span><strong>{totals.fromAppToday}</strong></article></section>}
    {page && <div className="filter-row"><ClinicTabs clinics={totals!.clinics} complaints={page.openComplaints} />{page.items.length > 5 && <label className="find"><Icon name="search" /><span className="visually-hidden">{t('اسم الدكتور أو الشارع')}</span><input type="search" value={find} onChange={event => setFind(event.target.value)} placeholder={t('اسم الدكتور أو الشارع')} /></label>}</div>}
    {page && !page.items.length && <Empty icon="clinic" title={msg('لسه مفيش عيادات في المنطقة')} action={<Link className="button primary" href="/clinics/new">{t('ضيف أول عيادة')}</Link>} />}
    {!!page?.items.length && !rows.length && <Empty icon="search" title={msg('مفيش عيادة بالاسم ده')} />}
    {!!rows.length && <div className="table-card"><table className="data-table stack clinics-table"><caption className="visually-hidden">{t('العيادات')}</caption>
      <thead><tr><th scope="col">{t('العيادة')}</th><th scope="col">{t('التخصص')}</th><th scope="col">{t('كشف / إعادة')}</th><th scope="col">{t('النهارده')}</th><th scope="col">{t('الحالة')}</th><th scope="col">{t('شغالة')}</th><th scope="col"><span className="visually-hidden">{t('التفاصيل')}</span></th></tr></thead>
      <tbody>{rows.map(row => { const shown = opened === row.id, state = stateOf(row, row.opensAt ? date(row.opensAt, 'time') : ''); return <Fragment key={row.id}><tr data-current={shown || undefined}>
        <td className="cell-wide"><span className="clinic-name"><Mark specialty={row.specialty} /><strong>{row.doctorName}</strong></span></td>
        <td className="clinic-specialty">{t(specialtyOf(row.specialty).label)}</td>
        <td data-label={t('الكشف')} className={row.ready ? undefined : 'cell-none'}>{row.ready ? <><bdi>{pounds(row.examPricePiasters)}</bdi> / {row.followUpPricePiasters ? <bdi>{pounds(row.followUpPricePiasters)}</bdi> : t('مجانًا')}</> : <span className="muted">{t('لسه ما اتحطش')}</span>}</td>
        <td data-label={t('محجوز')} className={row.ready ? 'clinic-booked' : 'cell-none'}>{row.ready ? t('{count} من {total}', { count: row.bookedToday, total: row.capacity }) : '—'}</td>
        <td className="clinic-state"><Badge tone={state.tone}>{t(state.text)}</Badge></td>
        <td className="clinic-on"><Switch on={row.isActive} label={t('تشغيل {name}', { name: row.doctorName })} disabled={locked || (!row.ready && !row.isActive)} onChange={on => turn(row, on)} /></td>
        <td className="cell-actions"><RowOpen open={shown} label={t('تفاصيل {name}', { name: row.doctorName })} onClick={() => open(shown ? '' : row.id)} /></td></tr>
        {shown && <tr className="row-detail"><td colSpan={7}>{details(row)}</td></tr>}</Fragment>; })}</tbody></table></div>}</>;
}
