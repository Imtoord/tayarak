'use client';
import { useCallback, useEffect, useId, useState } from 'react';
import { type Banner, bannerQuery, parseBanners } from '../banners.mjs';
import { accepted, parseVendors, type Vendor } from '../management.mjs';
import { pictureSrc, preparePicture } from '../picture.mjs';
import RecoveryStatus from '../recovery-status';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { Badge, Empty, Icon, PageHead, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import type { WebSession } from '../web-session.mjs';

const day = (value: string | null) => value ? new Date(value).toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' }) : null;

function Banners({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain, file = useId();
  const [rows, setRows] = useState<Banner[] | null>(null), [shops, setShops] = useState<Vendor[]>([]), [open, setOpen] = useState(false), [problem, setProblem] = useState(''), [removing, setRemoving] = useState(''), [reason, setReason] = useState('');
  const load = useCallback(async () => {
    setRows(null);
    setRows(parseBanners(await session.request(`admin/regions/${encodeURIComponent(region)}/banners`)));
    setShops(parseVendors(await session.request(`vendors?regionId=${encodeURIComponent(region)}`)).filter(vendor => vendor.category !== 'PHARMACY'));
  }, [session, region]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(() => load()); }, [load]);
  const create = async (form: HTMLFormElement) => {
    setProblem('');
    try {
      const values = Object.fromEntries(new FormData(form)), picture = (form.elements.namedItem('picture') as HTMLInputElement).files?.[0];
      if (!picture) throw new Error('اختار صورة للبانر.');
      const query = bannerQuery(values), blob = await preparePicture(picture, 'wide');
      desk.sendPicture(`admin/regions/${encodeURIComponent(region)}/banners?${query}`, blob, 'البانر ظهر في الصفحة الرئيسية للعملاء.', async () => { setOpen(false); await load(); });
    } catch (error) { setProblem(error instanceof Error ? error.message : 'البانر مااتحفظش.'); }
  };
  return <><PageHead title="بانرات الصفحة الرئيسية" actions={<><button disabled={desk.busy} onClick={() => read(() => load())}><Icon name="refresh" />تحديث</button><button className="primary" disabled={locked} aria-expanded={open} onClick={() => setOpen(!open)}>بانر جديد</button></>}>بتظهر فوق الصفحة الرئيسية لعملاء المنطقة بالترتيب، لحد 10 بانرات. البانر اللي بيفتح محل بيختفي لوحده لما المحل يقفل.</PageHead>
    <RecoveryStatus {...desk} />
    {open && <section className="panel"><h3>بانر جديد</h3>
      <form className="edit-form" onSubmit={event => { event.preventDefault(); void create(event.currentTarget); }}>
        <label>العنوان (العميل بيسمعه مع قارئ الشاشة)<input name="title" required minLength={2} maxLength={60} autoComplete="off" /></label>
        <label>بيفتح محل (اختياري)<select name="branchId" defaultValue=""><option value="">مش بيفتح محل</option>{shops.flatMap(vendor => vendor.branches.map(branch => <option key={branch.id} value={branch.id}>{vendor.name} – {branch.label}</option>))}</select></label>
        <label>الترتيب (الأصغر الأول)<input name="sortOrder" type="number" min={0} max={99} defaultValue={0} inputMode="numeric" /></label>
        <label>يبدأ (اختياري)<input name="startsAt" type="datetime-local" /></label>
        <label>ينتهي (اختياري)<input name="endsAt" type="datetime-local" /></label>
        <label htmlFor={file}>الصورة: عريضة، وهنقصّها من النص لو محتاجة</label><input id={file} name="picture" type="file" accept="image/*" required />
        {problem && <p role="alert" className="portal-error">{problem}</p>}
        <div className="button-row"><button className="primary" disabled={locked}>حفظ البانر</button><button type="button" onClick={() => setOpen(false)}>رجوع</button></div>
      </form></section>}
    {!rows && desk.busy && <Skeleton />}{rows && !rows.length && <Empty title="مفيش بانرات في المنطقة">العملاء بيشوفوا الصورة الثابتة لحد ما تضيف بانر.</Empty>}
    <div className="case-grid">{rows?.map(banner => <article className="case-card banner-card" key={banner.id}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={pictureSrc(banner.thumbUrl) ?? ''} alt={banner.title} width={banner.width} height={banner.height} />
      <header><div><h3>{banner.title}</h3><p>{banner.shopName ? `بيفتح ${banner.shopName}` : 'مش بيفتح محل'} • الترتيب {banner.sortOrder}</p></div><Badge tone={banner.live ? 'success' : 'neutral'}>{banner.live ? 'ظاهر دلوقتي' : 'لسه مبدأش'}</Badge></header>
      {(banner.startsAt || banner.endsAt) && <p>{banner.startsAt && <>من {day(banner.startsAt)} </>}{banner.endsAt && <>لحد {day(banner.endsAt)}</>}</p>}
      {removing === banner.id ? <form className="edit-form" onSubmit={event => { event.preventDefault(); desk.send(`banners/${banner.id}`, { reason: reason.trim() }, 'البانر اتشال.', async () => { setRemoving(''); setReason(''); await load(); }, 'DELETE'); }}><label>سبب شيل البانر<input value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} autoComplete="off" /></label><div className="button-row"><button className="danger" disabled={locked || !reason.trim()}>شيل البانر</button><button type="button" onClick={() => setRemoving('')}>رجوع</button></div></form>
        : <button disabled={locked} aria-label={`شيل بانر ${banner.title}`} onClick={() => setRemoving(banner.id)}>شيل</button>}
    </article>)}</div></>;
}
export default function Page() { return <SessionGate title="البانرات" roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <Banners session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>; }
