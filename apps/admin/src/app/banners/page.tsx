'use client';
import { useI18n, useT } from '../../l10n/provider';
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
import { Select } from '../select';

function Banners({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const { t, date } = useI18n();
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
      if (!picture) throw new Error(t('اختار صورة للبانر.'));
      const query = bannerQuery(values), blob = await preparePicture(picture, 'wide');
      desk.sendPicture(`admin/regions/${encodeURIComponent(region)}/banners?${query}`, blob, t('البانر ظهر في الصفحة الرئيسية للعملاء.'), async () => { setOpen(false); await load(); });
    } catch (error) { setProblem(error instanceof Error ? error.message : t('البانر مااتحفظش.')); }
  };
  return <><PageHead title={t('بانرات الصفحة الرئيسية')} actions={<><button disabled={desk.busy} onClick={() => read(() => load())}><Icon name="refresh" /><span className="label">{t('تحديث')}</span></button><button className="primary" disabled={locked} aria-expanded={open} onClick={() => setOpen(!open)}>{t('بانر جديد')}</button></>}>{t('بتظهر فوق الصفحة الرئيسية لعملاء المنطقة بالترتيب، لحد 10 بانرات. البانر اللي بيفتح محل بيختفي لوحده لما المحل يقفل.')}</PageHead>
    <RecoveryStatus {...desk} />
    {open && <section className="panel"><h3>{t('بانر جديد')}</h3>
      <form className="edit-form" onSubmit={event => { event.preventDefault(); void create(event.currentTarget); }}>
        <label>{t('العنوان (العميل بيسمعه مع قارئ الشاشة)')}<input name="title" required minLength={2} maxLength={60} autoComplete="off" /></label>
        <label>{t('بيفتح محل (اختياري)')}<Select name="branchId" defaultValue=""><option value="">{t('مش بيفتح محل')}</option>{shops.flatMap(vendor => vendor.branches.map(branch => <option key={branch.id} value={branch.id}>{vendor.name} – {branch.label}</option>))}</Select></label>
        <label>{t('الترتيب (الأصغر الأول)')}<input name="sortOrder" type="number" min={0} max={99} defaultValue={0} inputMode="numeric" /></label>
        <label>{t('يبدأ (اختياري)')}<input name="startsAt" type="datetime-local" /></label>
        <label>{t('ينتهي (اختياري)')}<input name="endsAt" type="datetime-local" /></label>
        <label htmlFor={file}>{t('الصورة: عريضة، وهنقصّها من النص لو محتاجة')}</label><input id={file} name="picture" type="file" accept="image/*" required />
        {problem && <p role="alert" className="portal-error">{t(problem)}</p>}
        <div className="button-row"><button className="primary" disabled={locked}>{t('حفظ البانر')}</button><button type="button" onClick={() => setOpen(false)}>{t('رجوع')}</button></div>
      </form></section>}
    {!rows && desk.busy && <Skeleton />}{rows && !rows.length && <Empty title={t('مفيش بانرات في المنطقة')}>{t('العملاء بيشوفوا الصورة الثابتة لحد ما تضيف بانر.')}</Empty>}
    <div className="case-grid">{rows?.map(banner => <article className="case-card banner-card" key={banner.id}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={pictureSrc(banner.thumbUrl) ?? ''} alt={banner.title} width={banner.width} height={banner.height} />
      <header><div><h3>{banner.title}</h3><p>{t('{opens} • الترتيب {order}', { opens: banner.shopName ? t('بيفتح {shopName}', { shopName: banner.shopName }) : t('مش بيفتح محل'), order: banner.sortOrder })}</p></div><Badge tone={banner.live ? 'success' : 'neutral'}>{banner.live ? t('ظاهر دلوقتي') : t('لسه مبدأش')}</Badge></header>
      {(banner.startsAt || banner.endsAt) && <p>{banner.startsAt && banner.endsAt ? t('من {from} لحد {to}', { from: date(banner.startsAt, 'dateTime'), to: date(banner.endsAt, 'dateTime') })
        : banner.startsAt ? t('بيبدأ {from}', { from: date(banner.startsAt, 'dateTime') }) : t('بينتهي {to}', { to: date(banner.endsAt!, 'dateTime') })}</p>}
      {removing === banner.id ? <form className="edit-form" onSubmit={event => { event.preventDefault(); desk.send(`banners/${banner.id}`, { reason: reason.trim() }, t('البانر اتشال.'), async () => { setRemoving(''); setReason(''); await load(); }, 'DELETE'); }}><label>{t('سبب شيل البانر')}<input value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} autoComplete="off" /></label><div className="button-row"><button className="danger" disabled={locked || !reason.trim()}>{t('شيل البانر')}</button><button type="button" onClick={() => setRemoving('')}>{t('رجوع')}</button></div></form>
        : <button disabled={locked} aria-label={t('شيل بانر {title}', { title: banner.title })} onClick={() => setRemoving(banner.id)}>{t('شيل')}</button>}
    </article>)}</div></>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('البانرات')} roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <Banners session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>; }
