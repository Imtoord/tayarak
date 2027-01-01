'use client';
import { useI18n, useT } from '../../l10n/provider';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { featureBody, type FeaturedShop, parseFeatured } from '../home-rows.mjs';
import RemoveForm from '../remove-form';
import { accepted, parseVendors, type Vendor } from '../management.mjs';
import RecoveryStatus from '../recovery-status';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { placeName } from '../names.mjs';
import { Badge, Empty, Icon, PageHead, Refresh, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import { readAllPages, type WebSession } from '../web-session.mjs';
import { Select } from '../select';

const problemOf = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;

function HomeRows({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const { t, date } = useI18n();
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [featured, setFeatured] = useState<FeaturedShop[] | null>(null), [shops, setShops] = useState<Vendor[]>([]);
  const [open, setOpen] = useState(''), [problem, setProblem] = useState('');
  const base = `admin/regions/${encodeURIComponent(region)}`;
  const load = useCallback(async () => {
    setFeatured(null);
    setFeatured(parseFeatured(await session.request(`${base}/featured-shops`)));
    setShops(parseVendors(await readAllPages(session, `vendors?regionId=${encodeURIComponent(region)}`)).filter(vendor => vendor.category !== 'PHARMACY'));
  }, [session, region, base]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(() => load()); }, [load]);
  const done = async () => { setOpen(''); await load(); }, added = { done: () => setOpen(''), reload: load };
  const featuredIds = new Set(featured?.filter(row => !row.ended).map(row => row.branchId));

  return <><Refresh busy={desk.busy} onClick={() => read(() => load())} />
    <PageHead title={t('صفوف الصفحة الرئيسية')} more={<><p>{t('المحلات المميزة بتظهر في صف «مميز». الفئات بقت في صفحة «الأقسام والأنواع».')} <Link href="/categories">{t('افتح الأقسام والأنواع')}</Link></p><p>{t('صف العروض بيظهر لوحده لما الكوبونات تتفعّل للطلبات الحقيقية.')}</p></>}>{t('العميل بيشوف بس اللي يقدر يطلبه دلوقتي.')}</PageHead>
    <RecoveryStatus {...desk} />

    <section className="panel"><header className="button-row"><h3>{t('المحلات المميزة')}</h3><button className="outline" disabled={locked} aria-expanded={open === 'feature'} onClick={() => setOpen(open === 'feature' ? '' : 'feature')}><Icon name="star" />{t('ميّز محل')}</button></header>
      {open === 'feature' && <form className="edit-form" onSubmit={event => {
        event.preventDefault(); setProblem('');
        try { desk.send(`${base}/featured-shops`, featureBody(Object.fromEntries(new FormData(event.currentTarget))), t('المحل ظهر في صف «مميز».'), added); } catch (error) { setProblem(problemOf(error, t('المحل مااتميّزش.'))); }
      }}>
        <label>{t('المحل')}<Select name="branchId" required defaultValue=""><option value="" disabled>{t('اختار محل')}</option>{shops.filter(vendor => vendor.isActive).flatMap(vendor => vendor.branches.filter(branch => branch.isActive && !featuredIds.has(branch.id)).map(branch => <option key={branch.id} value={branch.id}>{placeName(vendor.name, branch.label)}</option>))}</Select></label>
        <label>{t('الترتيب (الأصغر الأول)')}<input name="sortOrder" type="number" min={0} max={99} defaultValue={0} inputMode="numeric" /></label>
        <label>{t('ينتهي (اختياري، بتوقيت القاهرة)')}<input name="endsAt" type="datetime-local" /></label>
        {problem && <p role="alert" className="portal-error">{t(problem)}</p>}
        <div className="button-row"><button className="primary" disabled={locked}>{t('حفظ')}</button><button type="button" onClick={() => setOpen('')}>{t('رجوع')}</button></div>
      </form>}
      {!featured && desk.busy && <Skeleton />}
      {featured && !featured.length && <Empty icon="star" title={t('مفيش محلات مميزة')}>{t('صف «مميز» مش بيظهر للعملاء لحد ما تميّز محل.')}</Empty>}
      <div className="case-grid">{featured?.map(row => <article className="case-card" key={row.id}>
        <header><div><h3>{row.shopName}</h3><p>{row.endsAt ? t('الترتيب {order} • لحد {when}', { order: row.sortOrder, when: date(row.endsAt) }) : t('الترتيب {order}', { order: row.sortOrder })}</p></div><Badge tone={row.shown ? 'success' : 'neutral'}>{row.shown ? t('ظاهر دلوقتي') : row.ended ? t('خلص') : t('مخفي: المحل مقفول أو مفيش منتجات')}</Badge></header>
        {open === `unfeature:${row.id}` ? <RemoveForm label={t('سبب الشيل من «مميز»')} locked={locked} onCancel={() => setOpen('')} onRemove={reason => desk.send(`featured-shops/${encodeURIComponent(row.id)}`, { reason }, t('المحل اتشال من «مميز».'), done, 'DELETE')} />
          : <button disabled={locked} aria-label={t('شيل {shopName} من مميز', { shopName: row.shopName })} onClick={() => setOpen(`unfeature:${row.id}`)}>{t('شيل')}</button>}
      </article>)}</div>
    </section></>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('صفوف الرئيسية')} roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <HomeRows session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>; }
