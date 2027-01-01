'use client';
import { useState } from 'react';
import { msg } from '../../l10n/text.mjs';
import { useT } from '../../l10n/provider';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { PageHead, Segments } from '../ui';
import type { WebSession } from '../web-session.mjs';
import HomeCategories from './home-categories';
import Kinds from './kinds';
import MenuSections from './menu-sections';

type Tab = 'KINDS' | 'HOME' | 'MENU';
const tabs: { value: Tab; label: string; about: string }[] = [
  { value: 'KINDS', label: msg('أنواع المحلات'), about: msg('المحل نفسه إيه: خضار، جزارة، موبايلات…') },
  { value: 'HOME', label: msg('فئات الرئيسية'), about: msg('بتجمع منتجات من كل المحلات تحت اسم واحد في الصفحة الرئيسية للعميل.') },
  { value: 'MENU', label: msg('أقسام المنيو'), about: msg('بتقسّم منتجات كل محل جوه صفحته: وجبات، مشروبات…') },
];
/** One page for every kind of category (owner, 1 January 2027; docs/production/SHOP_KINDS.md). */
function Categories({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const t = useT(), [tab, setTab] = useState<Tab>('KINDS'), part = { session, expired, region };
  return <><PageHead title={t('الأقسام والأنواع')}>{t(tabs.find(one => one.value === tab)!.about)}</PageHead>
    <div className="filter-row"><Segments<Tab> label={t('اختار اللي هتعدّله')} value={tab} onChange={setTab} options={tabs} /></div>
    {tab === 'KINDS' ? <Kinds {...part} /> : tab === 'HOME' ? <HomeCategories {...part} /> : <MenuSections {...part} />}</>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('الأقسام والأنواع')} roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <Categories session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>; }
