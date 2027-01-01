'use client';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { msg } from '../../../l10n/text.mjs';
import { useI18n } from '../../../l10n/provider';
import { localPhone, memberLabels, parseStaff, sameDay, staffBody, type StaffRow } from '../../clinic.mjs';
import { AskForm, useAsk } from '../../inline-ask';
import Invitation from '../../invitation';
import { accepted } from '../../management.mjs';
import RecoveryStatus from '../../recovery-status';
import SessionGate from '../../session-gate';
import Sheet from '../../sheet';
import { Empty, Icon, Refresh, Skeleton, Switch, TopBar } from '../../ui';
import { useRecovery } from '../../use-recovery';
import { ApiError, phoneNumber, type WebSession } from '../../web-session.mjs';
import { useClinics } from '../use-clinics';

/** «موظفين العيادة»: each has an account of their own, and the doctor stops it in one press (docs/production/CLINICS.md). */
export default function Page() {
  return <SessionGate title={msg('موظفين العيادة')} roles={['MERCHANT']}>{(session, expired) => <Staff session={session} expired={expired} />}</SessionGate>;
}
const sees = [msg('اسم المريض وموبايله ودوره'), msg('نوع الزيارة وسعرها'), msg('تأخير الدكتور وقفل اليوم')], hidden = [msg('الإيرادات والتقرير'), msg('تغيير الأسعار والمواعيد'), msg('سجل المرضى'), msg('إضافة موظفين')];
type Form = { name: string; phone: string; email: string };

function Staff({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, date } = useI18n(), desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain, asking = useAsk();
  const { clinics, clinicId, find, picker } = useClinics(session, true), [rows, setRows] = useState<StaffRow[] | null>(null), [form, setForm] = useState<Form | null>(null), [problem, setProblem] = useState(''), [code, setCode] = useState<{ name: string; value: string | null } | null>(null);
  const load = useCallback(async (id: string) => setRows(parseStaff(await session.request(`clinics/${id}/staff`))), [session]);
  const first = useCallback(async () => { const id = await find(); if (id) await load(id); }, [find, load]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(first); }, [first]);
  if (clinics && !clinicId) return <Empty icon="badge" title={msg('القسم ده للدكتور بس')} />;

  const path = `clinics/${clinicId}/staff`, reload = () => load(clinicId), today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
  // A code is shown this once, so the page waits for it itself.
  const issue = (id: string, name: string) => desk.once(async () => { setCode(null); const made = await session.request<{ emailed: boolean; setupCode?: string }>(`${path}/${id}/code`, { method: 'POST', body: {} }); setCode({ name, value: made.setupCode ?? null }); });
  const add = (event: FormEvent) => {
    event.preventDefault(); setProblem(''); let body; try { body = staffBody({ ...form!, phone: phoneNumber(form!.phone) }); } catch (error) { setProblem(error instanceof ApiError ? error.message : msg('البيانات مش صحيحة.')); return; }
    desk.send(path, body, t('{name} اتضاف. اعمل له كود يدخل بيه.', { name: form!.name.trim() }), { done: () => { setForm(null); setCode(null); }, reload });
  };
  const turn = (row: StaffRow, isActive: boolean) => desk.send(`${path}/${row.id}`, { isActive }, isActive ? t('{name} يقدر يدخل تاني.', { name: row.displayName }) : t('{name} اتوقف، ودخوله وقف في ساعتها.', { name: row.displayName }), reload, 'PATCH');
  const seen = (row: StaffRow) => !row.activated ? t('لسه ما دخلش') : !row.lastSeenAt ? '—' : sameDay(row.lastSeenAt, today) ? t('النهارده {time}', { time: date(row.lastSeenAt, { hour: 'numeric', minute: '2-digit' }) }) : date(row.lastSeenAt, { day: 'numeric', month: 'long' });
  const field = (name: keyof Form, label: string, extra = {}) => <label>{label}<input value={form![name]} disabled={locked} autoComplete="off" onChange={event => setForm({ ...form!, [name]: event.target.value })} {...extra} /></label>;
  return <><TopBar>{picker(id => { setRows(null); setCode(null); read(() => load(id)); }, locked)}<button type="button" className="primary" disabled={locked || !rows} onClick={() => { setProblem(''); setForm({ name: '', phone: '', email: '' }); }}><Icon name="userPlus" /><span className="label">{t('ضيف موظف')}</span></button></TopBar><Refresh busy={locked} onClick={() => read(reload)} />
    {!form && <RecoveryStatus {...desk} />}{!rows && desk.busy && <Skeleton />}
    {code && (code.value === null ? <p role="status" className="portal-success">{t('الكود اتبعت على إيميل {name}.', { name: code.name })}</p> : <Invitation name={code.name} code={code.value} onClose={() => setCode(null)} />)}
    {rows && !rows.length && <Empty icon="badge" title={msg('لسه مفيش موظفين')}>{t('ضيف موظف الاستقبال، ويدخل على الدور بحسابه هو.')}</Empty>}
    {!!rows?.length && <div className="table-card"><table className="data-table stack staff-table"><caption className="visually-hidden">{t('موظفين العيادة')}</caption>
      <thead><tr><th scope="col">{t('الموظف')}</th><th scope="col">{t('الشغل')}</th><th scope="col">{t('آخر دخول')}</th><th scope="col">{t('الدخول')}</th><th scope="col">{t('شغال')}</th></tr></thead>
      <tbody>{rows.map(row => [<tr key={row.id}><td className="cell-wide"><span className="person"><span className="avatar" aria-hidden="true">{[...row.displayName.trim()][0] ?? ''}</span><span><strong>{row.displayName}</strong><small><bdi dir="ltr">{localPhone(row.phone)}</bdi></small></span></span></td><td data-label={t('الشغل')}>{t(memberLabels.RECEPTION)}</td><td data-label={t('آخر دخول')}>{seen(row)}</td>
        <td><button type="button" className="outline" disabled={locked || !row.isActive} onClick={() => issue(row.id, row.displayName)}>{row.activated ? t('كود كلمة مرور جديدة') : t('كود التفعيل')}</button></td>
        <td className="staff-on"><Switch on={row.isActive} label={t('{name} شغال', { name: row.displayName })} disabled={locked} onChange={on => on ? turn(row, true) : asking.open({ id: row.id, danger: true, label: t('هتوقف {name}؟ دخوله هيقف على كل الأجهزة.', { name: row.displayName }), submit: t('أيوه، وقّفه'), send: () => turn(row, false) })} /></td></tr>,
        asking.ask?.id === row.id && <tr className="row-detail" key={`${row.id}-ask`}><td colSpan={5}><AskForm asking={asking} id={row.id} busy={locked} /></td></tr>])}</tbody></table></div>}
    {rows && <section className="panel desk-sees" aria-labelledby="sees"><h2 id="sees">{t('الاستقبال يشوف إيه؟')}</h2><ul>{sees.map(text => <li key={text} data-on=""><Icon name="check" />{t(text)}</li>)}{hidden.map(text => <li key={text}><Icon name="ban" /><span className="visually-hidden">{t('مايشوفش:')} </span>{t(text)}</li>)}</ul></section>}
    {form && <Sheet title={t('ضيف موظف')} onClose={() => setForm(null)}><form noValidate onSubmit={add}>{field('name', t('الاسم'), { maxLength: 80, autoFocus: true })}{field('phone', t('الموبايل'), { type: 'tel', inputMode: 'tel', dir: 'ltr', maxLength: 20, placeholder: '01012345678' })}{field('email', t('الإيميل (اختياري)'), { type: 'email', dir: 'ltr', maxLength: 120 })}
      <p className="quiet-note">{t('هيدخل بموبايله وكلمة مرور يعملها هو، بكود تبعتهوله.')}</p>{problem && <p role="alert" className="portal-error">{t(problem)}</p>}<RecoveryStatus {...desk} done="" />
      <div className="sheet-buttons"><button className="primary" disabled={locked}>{t('ضيف الموظف')}</button><button type="button" disabled={locked} onClick={() => setForm(null)}>{t('رجوع')}</button></div></form></Sheet>}</>;
}
