'use client';
import { useI18n, useT } from '../../l10n/provider';
import Link from 'next/link';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { type Account, accountState, grantsFor, invitation, parseAccounts, roleLabels } from '../accounts.mjs';
import EditForm, { Field } from '../edit-form';
import { showOpened } from '../into-view';
import { accepted, parseVendors, type Vendor } from '../management.mjs';
import RecoveryStatus from '../recovery-status';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { placeName } from '../names.mjs';
import { Badge, Empty, Icon, PageHead, RowOpen, Segments, Skeleton, TopBar } from '../ui';
import { useRecovery } from '../use-recovery';
import { phoneNumber, readAllPages, type WebSession } from '../web-session.mjs';
import { Select } from '../select';

type Page = ReturnType<typeof parseAccounts>;
const Branches = ({ vendors, chosen = [] }: { vendors: Vendor[]; chosen?: string[] }) => {
  const t = useT();
  return <fieldset className="wide"><legend>{t('الفروع اللي هيشوفها')}</legend>{!vendors.length && <p>{t('ضيف محل الأول من صفحة المحلات.')}</p>}{vendors.flatMap(vendor => vendor.branches.map(branch => <label className="check" key={branch.id}><input type="checkbox" name={`branch:${branch.id}`} defaultChecked={chosen.includes(branch.id)} />{placeName(vendor.name, branch.label)}</label>))}</fieldset>;
};
const picked = (values: Record<string, unknown>) => Object.entries(values).filter(([name, value]) => name.startsWith('branch:') && value === true).map(([name]) => name.slice(7));

/** Branches of another region are not on this form, so saving must keep them. */
const elsewhere = (row: Account, vendors: Vendor[]) => row.branches.map(branch => branch.id).filter(id => !vendors.some(vendor => vendor.branches.some(branch => branch.id === id)));
function Invitation({ name, code, onClose }: { name: string; code: string; onClose: () => void }) {
  const t = useT();
  const text = t(invitation(name, code, location.origin)), [copied, setCopied] = useState(false);
  return <section ref={showOpened} className="panel" role="status"><h3>{t('كود تفعيل {name}', { name })}</h3><p>{t('ابعته لصاحب الحساب بنفسك. مش هيظهر تاني، ولو ضاع اعمل كود جديد.')}</p><pre className="invitation">{text}</pre>
    <div className="button-row"><button className="primary" onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true))}>{copied ? t('اتنسخت') : t('نسخ الرسالة')}</button><button onClick={onClose}>{t('خلصت')}</button></div></section>;
}
function Accounts({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const { t, date } = useI18n();
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [page, setPage] = useState<Page | null>(null), [vendors, setVendors] = useState<Vendor[]>([]), [role, setRole] = useState(''), [search, setSearch] = useState(''), [open, setOpen] = useState(''), [newRole, setNewRole] = useState(''), [code, setCode] = useState<{ name: string; value: string } | null>(null);
  const load = useCallback(async (after?: string, query = search, kind = role) => {
    if (!after) { setPage(null); setOpen(''); }
    const next = parseAccounts(await session.request(`admin/users?regionId=${encodeURIComponent(region)}${kind ? `&role=${kind}` : ''}${query.trim() ? `&search=${encodeURIComponent(query.trim())}` : ''}${after ? `&after=${encodeURIComponent(after)}` : ''}`));
    setPage(old => after && old ? { ...next, items: [...old.items, ...next.items] } : next);
  }, [session, region, role, search]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(async () => { setVendors(parseVendors(await readAllPages(session, `vendors?regionId=${encodeURIComponent(region)}`))); await load(); }); }, [session, region]);
  const [sessions, setSessions] = useState<{ id: string; createdAt: string; lastSeenAt: string; app: boolean }[]>([]);
  const openSessions = (row: { id: string }) => read(async () => { setSessions(await session.request(`admin/users/${row.id}/sessions`)); setOpen(`sessions:${row.id}`); });
  const issue = (row: { id: string; displayName: string }, reason: string) => desk.once(async () => { setCode(null); const result = await session.request<{ setupCode: string }>(`admin/users/${row.id}/setup-code`, { method: 'POST', body: { reason } }); setCode({ name: row.displayName, value: result.setupCode }); setOpen(''); });
  const where = (row: Account) => row.role === 'MERCHANT' ? row.branches.map(b => placeName(b.vendorName, b.label)).join(t('، ')) : row.regions.map(r => r.name).join(t('، '));
  const tones: Record<string, 'info' | 'warning' | 'success' | 'neutral'> = { ADMIN: 'info', SUPER_ADMIN: 'info', FINANCE: 'warning', MERCHANT: 'success' };
  return <><TopBar><button className="icon-button" disabled={desk.busy} aria-label={t('تحديث')} onClick={() => read(() => load())}><Icon name="refresh" /></button><button className="primary" disabled={locked} aria-expanded={open === 'new'} onClick={() => { setNewRole(''); setOpen(open === 'new' ? '' : 'new'); }}><Icon name="plus" /><span>{t('حساب جديد')}</span></button></TopBar>
    <PageHead title={t('الحسابات والصلاحيات')} more={<>{t('العملاء بيسجلوا بنفسهم من التطبيق. باقي الحسابات بتتعمل هنا، وصاحب الحساب هو اللي بيختار كلمة مروره.')} {t('كلمة السر محدش بيشوفها. لو حد نسيها، اعمله كود جديد يستخدمه مرة واحدة.')}</>} />
    <div className="support-tools"><Segments label={t('نوع الحساب')} value={role} disabled={desk.busy} options={[{ value: '', label: t('الكل') }, ...Object.entries(roleLabels).map(([value, label]) => ({ value, label }))]} onChange={next => { setRole(next); read(() => load(undefined, search, next)); }} />
      <form className="find-form" role="search" onSubmit={event => { event.preventDefault(); read(() => load()); }}><label className="find"><Icon name="search" /><span className="visually-hidden">{t('الاسم أو رقم الموبايل')}</span><input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder={t('الاسم أو رقم الموبايل')} maxLength={80} autoComplete="off" /></label><button disabled={desk.busy}>{t('بحث')}</button></form></div>
    <RecoveryStatus {...desk} />{code && <Invitation name={code.name} code={code.value} onClose={() => { setCode(null); read(() => load()); }} />}
    {open === 'new' && page && <section ref={showOpened} className="panel"><h3>{t('حساب جديد')}</h3><EditForm submit={t('إنشاء الحساب')} busy={locked} onCancel={() => setOpen('')} onSave={(values, reason) => desk.send('admin/users', { phone: phoneNumber(values.phone), displayName: String(values.displayName).trim(), role: values.role, email: String(values.email ?? '').trim() || null, ...grantsFor(String(values.role), region, picked(values)), reason }, t('الحساب اتعمل. اعمل له كود تفعيل من قايمة الحسابات.'), { done: () => load() })}>
      <Field name="displayName" label={t('الاسم')} decimal={false} /><label>{t('رقم الموبايل')}<input name="phone" type="tel" dir="ltr" placeholder="01…" autoComplete="off" required /></label>
      <label>{t('الإيميل (اختياري)')}<input name="email" type="email" dir="ltr" autoComplete="off" placeholder="name@example.com" /><small>{t('كود «نسيت كلمة المرور» وكود تغيير الرقم بيوصلوا عليه.')}</small></label>
      <label>{t('نوع الحساب')}<Select name="role" required defaultValue="" onChange={event => setNewRole(event.target.value)}><option value="" disabled>{t('اختار النوع')}</option>{page.creatableRoles.map(value => <option key={value} value={value}>{t(roleLabels[value])}</option>)}</Select></label>{newRole === 'MERCHANT' && <Branches vendors={vendors} />}</EditForm></section>}
    {open === 'customer' && <section ref={showOpened} id="new-customer" className="panel"><h3>{t('عميل جديد بكود تفعيل')}</h3><p className="small-note">{t('لعميل معندوش إيميل، لو الخاصية متفعّلة. اتأكد من رقم العميل بنفسك قبل ما تعمل الحساب.')}</p><EditForm submit={t('إنشاء الحساب والكود')} busy={locked} onCancel={() => setOpen('')} onSave={(values, reason) => desk.once(async () => { setCode(null); const name = String(values.displayName).trim(); const result = await session.request<{ setupCode: string }>('admin/users/customers', { method: 'POST', body: { phone: phoneNumber(values.phone), displayName: name, reason } }); setCode({ name, value: result.setupCode }); setOpen(''); })}>
      <Field name="displayName" label={t('اسم العميل')} decimal={false} /><label>{t('رقم الموبايل')}<input name="phone" type="tel" dir="ltr" placeholder="01…" autoComplete="off" required /></label></EditForm></section>}
    {!page && desk.busy && <Skeleton />}{page && !page.items.length && <Empty icon="people" title={t('مفيش حسابات بالبحث ده')} />}
    {!!page?.items.length && <div className="table-card"><table className="data-table stack"><caption className="visually-hidden">{t('الحسابات')}</caption><thead><tr><th scope="col">{t('الاسم')}</th><th scope="col">{t('الدور')}</th><th scope="col">{t('المنطقة أو الفروع')}</th><th scope="col">{t('الدخول بخطوتين')}</th><th scope="col">{t('الحالة')}</th><th scope="col"><span className="visually-hidden">{t('التفاصيل')}</span></th></tr></thead>
      <tbody>{page.items.map(row => { const state = accountState(row), opened = open === row.id || open.endsWith(`:${row.id}`), twoStep = row.mfaOffered ?? !['CUSTOMER', 'RIDER'].includes(row.role); return <Fragment key={`${row.id}:${row.version}`}><tr data-current={opened || undefined}>
        <td className="cell-wide"><span className="person"><span className="avatar" aria-hidden="true">{[...row.displayName.trim()][0] ?? ''}</span><span><strong>{row.displayName}</strong><small><bdi dir="ltr">{row.phone}</bdi></small></span></span></td>
        <td><Badge tone={tones[row.role] ?? 'neutral'}>{t(roleLabels[row.role])}</Badge></td>
        <td data-label={row.role === 'MERCHANT' ? t('الفروع') : t('المنطقة')} className={where(row) ? 'cell-where' : 'cell-none'}>{where(row) || '—'}</td>
        <td data-label={t('الدخول بخطوتين')} className={twoStep ? undefined : 'cell-none'}>{twoStep ? <Badge tone={row.mfaEnabled ? 'success' : 'warning'}>{row.mfaEnabled ? t('مفعّل') : t('مش مفعّل')}</Badge> : <span className="muted">—</span>}</td>
        <td><Badge tone={state.tone}>{t(state.label)}</Badge></td>
        <td className="cell-actions">{row.canManage && <RowOpen open={opened} label={t('خيارات {displayName}', { displayName: row.displayName })} onClick={() => setOpen(opened ? '' : `menu:${row.id}`)} />}</td></tr>
        {opened && row.canManage && <tr className="row-detail"><td colSpan={6}><div className="account-detail">
      {row.role === 'RIDER' && row.isActive && !row.riderStatus && <Link href="/riders">{t('كمّل ملف المندوب')}</Link>}
      {open === row.id ? <EditForm submit={t('حفظ')} busy={locked} onCancel={() => setOpen('')} onSave={(values, reason) => desk.send(`admin/users/${row.id}`, { expectedVersion: row.version, displayName: String(values.displayName).trim(), isActive: values.isActive === true, ...(row.role === 'CUSTOMER' || String(values.email ?? '').trim() === (row.email ?? '') ? {} : { email: String(values.email ?? '').trim() || null }), ...(row.role === 'MERCHANT' ? grantsFor('MERCHANT', region, [...picked(values), ...elsewhere(row, vendors)]) : {}), reason }, t('الحساب اتحدّث.'), () => load(), 'PATCH')}>
        <Field name="displayName" label={t('الاسم')} value={row.displayName} decimal={false} />{row.role !== 'CUSTOMER' && <label>{t('الإيميل (اختياري)')}<input name="email" type="email" dir="ltr" autoComplete="off" defaultValue={row.email ?? ''} /><small>{t('كود «نسيت كلمة المرور» وكود تغيير الرقم بيوصلوا عليه.')}</small></label>}{row.role === 'MERCHANT' && <Branches vendors={vendors} chosen={row.branches.map(b => b.id)} />}<label className="check"><input type="checkbox" name="isActive" defaultChecked={row.isActive} />{t('الحساب شغال')}</label><p className="small-note">{t('لما تقفل الحساب، صاحبه بيخرج فورًا من كل الأجهزة.')}</p></EditForm>
        : open === `code:${row.id}` ? <EditForm submit={t('إنشاء كود')} busy={locked} onCancel={() => setOpen('')} onSave={(_, reason) => issue(row, reason)}><p className="small-note">{t('اتأكد إن اللي طلب الكود هو صاحب الحساب. الكود الجديد بيلغي القديم.')}</p></EditForm>
        : open === `sessions:${row.id}` ? <EditForm submit={t('إنهاء كل الجلسات')} busy={locked} onCancel={() => setOpen('')} onSave={(_, reason) => desk.send(`admin/users/${row.id}/sessions/revoke`, { reason }, t('كل جلسات الحساب اتقفلت. صاحبه هيدخل من جديد.'), () => { setOpen(''); return load(); })}>
          {sessions.length ? <ul className="line-items">{sessions.map(s => <li key={s.id}><span>{t('{kind} • بدأت {at}', { kind: s.app ? t('تطبيق موبايل') : t('متصفح'), at: date(s.createdAt, 'shortDateTime') })}</span><span>{t('آخر استخدام {at}', { at: date(s.lastSeenAt, 'shortDateTime') })}</span></li>)}</ul> : <p>{t('مفيش جلسات مفتوحة.')}</p>}
          <p className="small-note">{t('استخدمها لو موبايل ضاع أو في شك إن حد تاني دخل على الحساب. السبب بيتسجل.')}</p></EditForm>
        : open === `mfa:${row.id}` ? <EditForm submit={t('إلغاء الخطوة التانية')} busy={locked} onCancel={() => setOpen('')} onSave={(_, reason) => desk.send(`admin/users/${row.id}/mfa-reset`, { reason }, t('الخطوة التانية اتلغت وصاحب الحساب خرج. هيفعّلها من جديد.'), () => load())}><p className="small-note">{t('اعمل ده بس لو اتأكدت بنفسك إن صاحب الحساب ضاع منه موبايله وأكواد الطوارئ.')}</p></EditForm>
        : <div className="button-row"><button disabled={locked} aria-label={t('تعديل {displayName}', { displayName: row.displayName })} onClick={() => setOpen(row.id)}>{t('تعديل')}</button><button disabled={locked} aria-label={t('جلسات {displayName}', { displayName: row.displayName })} onClick={() => openSessions(row)}>{t('الجلسات')}</button>{(row.canGetSetupCode ?? row.role !== 'CUSTOMER') && row.isActive && <button disabled={locked} aria-label={t('كود تفعيل {displayName}', { displayName: row.displayName })} onClick={() => setOpen(`code:${row.id}`)}>{row.activated ? t('كلمة مرور جديدة') : t('كود تفعيل')}</button>}{twoStep && row.mfaEnabled && <button disabled={locked} aria-label={t('إلغاء الخطوة التانية لـ {displayName}', { displayName: row.displayName })} onClick={() => setOpen(`mfa:${row.id}`)}>{t('إلغاء الخطوة التانية')}</button>}</div>}</div></td></tr>}</Fragment>; })}</tbody></table></div>}
    {page?.nextAfter && <button disabled={desk.busy} onClick={() => read(() => load(page.nextAfter!))}>{t('حسابات أكتر')}</button>}
    {/* Its form is above the list: pressed again, it leads back to the form with what is typed in it. */}
    {page && <button className="outline" disabled={locked} aria-expanded={open === 'customer'} onClick={() => open === 'customer' ? showOpened(document.getElementById('new-customer')) : setOpen('customer')}><Icon name="plus" /><span>{t('عميل جديد بكود تفعيل')}</span></button>}</>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('الحسابات')} roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <Accounts session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>; }
