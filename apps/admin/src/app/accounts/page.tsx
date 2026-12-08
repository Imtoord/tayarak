'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { type Account, accountState, grantsFor, invitation, parseAccounts, roleLabels } from '../accounts.mjs';
import EditForm, { Field } from '../edit-form';
import { accepted, parseVendors, type Vendor } from '../management.mjs';
import RecoveryStatus from '../recovery-status';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { Badge, Empty, Icon, PageHead, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import { phoneNumber, type WebSession } from '../web-session.mjs';

type Page = ReturnType<typeof parseAccounts>;
const Branches = ({ vendors, chosen = [] }: { vendors: Vendor[]; chosen?: string[] }) => <fieldset className="wide"><legend>الفروع اللي هيشوفها</legend>{!vendors.length && <p>ضيف محل الأول من صفحة المحلات.</p>}{vendors.flatMap(vendor => vendor.branches.map(branch => <label className="check" key={branch.id}><input type="checkbox" name={`branch:${branch.id}`} defaultChecked={chosen.includes(branch.id)} />{vendor.name} • {branch.label}</label>))}</fieldset>;
const picked = (values: Record<string, unknown>) => Object.entries(values).filter(([name, value]) => name.startsWith('branch:') && value === true).map(([name]) => name.slice(7));

/** Branches of another region are not on this form, so saving must keep them. */
const elsewhere = (row: Account, vendors: Vendor[]) => row.branches.map(branch => branch.id).filter(id => !vendors.some(vendor => vendor.branches.some(branch => branch.id === id)));
function Invitation({ name, code, onClose }: { name: string; code: string; onClose: () => void }) {
  const text = invitation(name, code, location.origin), [copied, setCopied] = useState(false);
  return <section className="panel" role="status"><h3>كود تفعيل {name}</h3><p>ابعته لصاحب الحساب بنفسك. مش هيظهر تاني، ولو ضاع اعمل كود جديد.</p><pre className="invitation">{text}</pre>
    <div className="button-row"><button className="primary" onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true))}>{copied ? 'اتنسخت' : 'نسخ الرسالة'}</button><button onClick={onClose}>خلصت</button></div></section>;
}
function Accounts({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [page, setPage] = useState<Page | null>(null), [vendors, setVendors] = useState<Vendor[]>([]), [role, setRole] = useState(''), [search, setSearch] = useState(''), [open, setOpen] = useState(''), [newRole, setNewRole] = useState(''), [code, setCode] = useState<{ name: string; value: string } | null>(null);
  const load = useCallback(async (after?: string, query = search, kind = role) => {
    if (!after) { setPage(null); setOpen(''); }
    const next = parseAccounts(await session.request(`admin/users?regionId=${encodeURIComponent(region)}${kind ? `&role=${kind}` : ''}${query.trim() ? `&search=${encodeURIComponent(query.trim())}` : ''}${after ? `&after=${encodeURIComponent(after)}` : ''}`));
    setPage(old => after && old ? { ...next, items: [...old.items, ...next.items] } : next);
  }, [session, region, role, search]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(async () => { const shops: Vendor[] = []; for (let next = ''; ;) { const part = parseVendors(await session.request(`vendors?regionId=${encodeURIComponent(region)}${next}`)); shops.push(...part); if (part.length < 50) break; next = `&cursor=${encodeURIComponent(part[49].id)}`; } setVendors(shops); await load(); }); }, [session, region]);
  const [sessions, setSessions] = useState<{ id: string; createdAt: string; lastSeenAt: string; app: boolean }[]>([]);
  const openSessions = (row: { id: string }) => read(async () => { setSessions(await session.request(`admin/users/${row.id}/sessions`)); setOpen(`sessions:${row.id}`); });
  const issue = (row: { id: string; displayName: string }, reason: string) => read(async () => { setCode(null); const result = await session.request<{ setupCode: string }>(`admin/users/${row.id}/setup-code`, { method: 'POST', body: { reason } }); setCode({ name: row.displayName, value: result.setupCode }); setOpen(''); });
  const where = (row: Account) => row.role === 'MERCHANT' ? row.branches.map(b => `${b.vendorName} • ${b.label}`).join('، ') : row.regions.map(r => r.name).join('، ');
  return <><PageHead title="الحسابات والصلاحيات" actions={<><button disabled={desk.busy} onClick={() => read(() => load())}><Icon name="refresh" />تحديث</button><button className="primary" disabled={locked} aria-expanded={open === 'new'} onClick={() => setOpen(open === 'new' ? '' : 'new')}>حساب جديد</button></>}>العملاء بيسجلوا بنفسهم من التطبيق. باقي الحسابات بتتعمل هنا، وصاحب الحساب هو اللي بيختار كلمة مروره.</PageHead>
    <form className="filter-row" role="search" onSubmit={event => { event.preventDefault(); read(() => load()); }}><label>الاسم أو رقم الموبايل<input value={search} onChange={event => setSearch(event.target.value)} maxLength={80} autoComplete="off" /></label><label>نوع الحساب<select value={role} onChange={event => { setRole(event.target.value); read(() => load(undefined, search, event.target.value)); }}><option value="">الكل</option>{Object.entries(roleLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><button disabled={desk.busy}>بحث</button></form>
    <RecoveryStatus {...desk} />{code && <Invitation name={code.name} code={code.value} onClose={() => { setCode(null); read(() => load()); }} />}
    {open === 'new' && page && <section className="panel"><h3>حساب جديد</h3><EditForm submit="إنشاء الحساب" busy={locked} onCancel={() => setOpen('')} onChange={values => setNewRole(String(values.role))} onSave={(values, reason) => desk.send('admin/users', { phone: phoneNumber(values.phone), displayName: String(values.displayName).trim(), role: values.role, ...grantsFor(String(values.role), region, picked(values)), reason }, 'الحساب اتعمل. اعمل له كود تفعيل من قايمة الحسابات.', () => load())}>
      <Field name="displayName" label="الاسم" decimal={false} /><label>رقم الموبايل<input name="phone" type="tel" dir="ltr" placeholder="01…" autoComplete="off" required /></label>
      <label>نوع الحساب<select name="role" required defaultValue=""><option value="" disabled>اختار النوع</option>{page.creatableRoles.map(value => <option key={value} value={value}>{roleLabels[value]}</option>)}</select></label>{newRole === 'MERCHANT' && <Branches vendors={vendors} />}</EditForm></section>}
    <p className="small-note"><button disabled={locked} aria-expanded={open === 'customer'} onClick={() => setOpen(open === 'customer' ? '' : 'customer')}>عميل جديد بكود تفعيل</button> للتجربة من غير رسايل SMS، لو الخاصية متفعّلة. اتأكد من رقم العميل بنفسك قبل ما تعمل الحساب.</p>
    {open === 'customer' && <section className="panel"><h3>عميل جديد</h3><EditForm submit="إنشاء الحساب والكود" busy={locked} onCancel={() => setOpen('')} onSave={(values, reason) => read(async () => { setCode(null); const name = String(values.displayName).trim(); const result = await session.request<{ setupCode: string }>('admin/users/customers', { method: 'POST', body: { phone: phoneNumber(values.phone), displayName: name, reason } }); setCode({ name, value: result.setupCode }); setOpen(''); })}>
      <Field name="displayName" label="اسم العميل" decimal={false} /><label>رقم الموبايل<input name="phone" type="tel" dir="ltr" placeholder="01…" autoComplete="off" required /></label></EditForm></section>}
    {!page && desk.busy && <Skeleton />}{page && !page.items.length && <Empty title="مفيش حسابات بالبحث ده" />}
    <div className="case-grid">{page?.items.map(row => { const state = accountState(row); return <article className="case-card" key={`${row.id}:${row.version}`}><header><div><h3>{row.displayName}</h3><p>{roleLabels[row.role]} • <bdi dir="ltr">{row.phone}</bdi></p></div><Badge tone={state.tone}>{state.label}</Badge></header>
      {where(row) && <p>{where(row)}</p>}{!['CUSTOMER', 'RIDER'].includes(row.role) && <p>{row.mfaEnabled ? 'الدخول بخطوتين شغال' : 'الدخول بخطوتين مقفول'}</p>}{row.role === 'RIDER' && row.isActive && !row.riderStatus && <Link href="/riders">كمّل ملف المندوب</Link>}
      {row.canManage && (open === row.id ? <EditForm submit="حفظ" busy={locked} onCancel={() => setOpen('')} onSave={(values, reason) => desk.send(`admin/users/${row.id}`, { expectedVersion: row.version, displayName: String(values.displayName).trim(), isActive: values.isActive === true, ...(row.role === 'MERCHANT' ? grantsFor('MERCHANT', region, [...picked(values), ...elsewhere(row, vendors)]) : {}), reason }, 'الحساب اتحدّث.', () => load(), 'PATCH')}>
        <Field name="displayName" label="الاسم" value={row.displayName} decimal={false} />{row.role === 'MERCHANT' && <Branches vendors={vendors} chosen={row.branches.map(b => b.id)} />}<label className="check"><input type="checkbox" name="isActive" defaultChecked={row.isActive} />الحساب شغال</label><p className="small-note">لما تقفل الحساب، صاحبه بيخرج فورًا من كل الأجهزة.</p></EditForm>
        : open === `code:${row.id}` ? <EditForm submit="إنشاء كود" busy={locked} onCancel={() => setOpen('')} onSave={(_, reason) => issue(row, reason)}><p className="small-note">اتأكد إن اللي طلب الكود هو صاحب الحساب. الكود الجديد بيلغي القديم.</p></EditForm>
        : open === `sessions:${row.id}` ? <EditForm submit="إنهاء كل الجلسات" busy={locked} onCancel={() => setOpen('')} onSave={(_, reason) => desk.send(`admin/users/${row.id}/sessions/revoke`, { reason }, 'كل جلسات الحساب اتقفلت. صاحبه هيدخل من جديد.', () => { setOpen(''); return load(); })}>
          {sessions.length ? <ul className="line-items">{sessions.map(s => <li key={s.id}><span>{s.app ? 'تطبيق موبايل' : 'متصفح'} • بدأت {new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'short' }).format(new Date(s.createdAt))}</span><span>آخر استخدام {new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'short' }).format(new Date(s.lastSeenAt))}</span></li>)}</ul> : <p>مفيش جلسات مفتوحة.</p>}
          <p className="small-note">استخدمها لو موبايل ضاع أو في شك إن حد تاني دخل على الحساب. السبب بيتسجل.</p></EditForm>
        : open === `mfa:${row.id}` ? <EditForm submit="إلغاء الخطوة التانية" busy={locked} onCancel={() => setOpen('')} onSave={(_, reason) => desk.send(`admin/users/${row.id}/mfa-reset`, { reason }, 'الخطوة التانية اتلغت وصاحب الحساب خرج. هيفعّلها من جديد.', () => load())}><p className="small-note">اعمل ده بس لو اتأكدت بنفسك إن صاحب الحساب ضاع منه موبايله وأكواد الطوارئ.</p></EditForm>
        : <div className="button-row"><button disabled={locked} aria-label={`تعديل ${row.displayName}`} onClick={() => setOpen(row.id)}>تعديل</button><button disabled={locked} aria-label={`جلسات ${row.displayName}`} onClick={() => openSessions(row)}>الجلسات</button>{row.role !== 'CUSTOMER' && row.isActive && <button disabled={locked} aria-label={`كود تفعيل ${row.displayName}`} onClick={() => setOpen(`code:${row.id}`)}>{row.activated ? 'كلمة مرور جديدة' : 'كود تفعيل'}</button>}{row.mfaEnabled && <button disabled={locked} aria-label={`إلغاء الخطوة التانية لـ ${row.displayName}`} onClick={() => setOpen(`mfa:${row.id}`)}>إلغاء الخطوة التانية</button>}</div>)}</article>; })}</div>
    {page?.nextAfter && <button disabled={desk.busy} onClick={() => read(() => load(page.nextAfter!))}>حسابات أكتر</button>}</>;
}
export default function Page() { return <SessionGate title="الحسابات" roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <Accounts session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>; }
