'use client';
import { useT } from '../../../l10n/provider';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import CuisinePicker from '../../cuisine-picker';
import { minutesText } from '../../lengths.mjs';
import { accepted, parseVendors, takesOrders, type Vendor } from '../../management.mjs';
import Notifications from '../../notifications';
import RecoveryStatus from '../../recovery-status';
import SessionGate from '../../session-gate';
import ShopPicture from '../../shop-picture';
import { Badge, Icon } from '../../ui';
import { useRecovery } from '../../use-recovery';
import type { WebSession } from '../../web-session.mjs';
import MerchantSummary from '../summary';
import ShopPlace from '../shop-place';
import Today from '../today';

/** The shop as customers see it (design v5): its pictures, its branches, its food types and its alerts. */
function Shop({ session, expired }: { session: WebSession; expired: () => void }) {
  const t = useT();
  const desk = useRecovery(session, expired, accepted), { read } = desk;
  const [vendors, setVendors] = useState<Vendor[] | null>(null);
  const load = useCallback(async () => {
    const all: Vendor[] = []; for (let cursor = ''; ;) { const page = parseVendors(await session.request(`vendors${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`)); all.push(...page); if (page.length < 50) break; cursor = page[page.length - 1].id; }
    setVendors(all);
  }, [session]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(load); }, [load]);
  return <><RecoveryStatus {...desk} />
    {vendors?.map((vendor, index) => <div className="settings-layout" key={vendor.id}>
      <div className="screen-part">
        <section className="panel" aria-label={t('صور {name}', { name: vendor.name })}><h2>{vendor.name}</h2><p className="small-note">{vendor.category === 'PHARMACY' ? t('الصور بتتراجع من الإدارة قبل ما تظهر للعملاء.') : t('الصورة بتظهر للعملاء أول ما تضيفها.')}</p>
          <div className="shop-pictures">{(['logo', 'cover'] as const).map(kind => <ShopPicture key={kind} session={session} vendor={vendor} kind={kind} state={vendor.pictures?.[kind]} staff={false} desk={desk} reload={load} />)}</div></section>
        <section className="panel" aria-labelledby={`branches-${vendor.id}`}><h2 id={`branches-${vendor.id}`}>{t('بيانات الفرع')}</h2>
          <ul className="branch-list">{vendor.branches.map(branch => <li key={branch.id}><div><strong>{branch.label}</strong><span><Icon name="map" /> {branch.addressText}</span><span>{branch.readyInSeconds === null ? t('لسه مفيش وقت تجهيز') : t('بيجهز في {time}', { time: minutesText(Math.ceil(branch.readyInSeconds / 60)) })}</span></div><Badge tone={takesOrders(branch) ? 'success' : 'neutral'}>{takesOrders(branch) ? t('فاتح') : branch.isActive ? t('مقفول دلوقتي') : t('مقفول')}</Badge><ShopPlace session={session} branch={branch} desk={desk} reload={load} /></li>)}</ul>
          <p className="small-note">{t('الاسم والعنوان بتغيّرهم الإدارة. كلّمها من «المساعدة».')} <Link href="/merchant/hours">{t('مواعيد الشغل ووقت التجهيز')}</Link></p></section></div>
      <div className="screen-part">
        {vendor.category !== 'PHARMACY' && <CuisinePicker session={session} expired={expired} vendorId={vendor.id} saved={vendor.cuisines} reload={load} />}
        {index === 0 && <Notifications session={session} expired={expired} />}</div>
    </div>)}
    {vendors?.length === 0 && <Notifications session={session} expired={expired} />}</>;
}
export default function Page() {
  const t = useT();
  return <SessionGate title={t('إعدادات المحل')} roles={['MERCHANT']}>{(session, expired) => <>
    <Shop session={session} expired={expired} />
    <MerchantSummary session={session} expired={expired}><Today session={session} expired={expired} /></MerchantSummary></>}</SessionGate>;
}
