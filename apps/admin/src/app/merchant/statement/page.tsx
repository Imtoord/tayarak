'use client';
import { useT } from '../../../l10n/provider';
import { useState } from 'react';
import GoodsTable from '../../goods-table';
import PeriodForm from '../../period-form';
import RecoveryStatus from '../../recovery-status';
import SessionGate from '../../session-gate';
import LiveShopStatement from '../../live-shop-statement';
import OwnCommissionSection from '../../own-commission';
import { type Goods, parseGoods } from '../../settlements.mjs';
import { Empty, Skeleton } from '../../ui';
import { useRecovery } from '../../use-recovery';
import { serviceOff, type WebSession } from '../../web-session.mjs';

function GoodsStatement({ session, expired }: { session: WebSession; expired: () => void }) {
  const t = useT();
  const desk = useRecovery(session, expired), [goods, setGoods] = useState<Goods | null>(null);
  // Demo goods only: on a server without the demo the real orders above are the whole page.
  if (desk.error === serviceOff) return null;
  return <section className="report" aria-labelledby="goods-statement"><h2 id="goods-statement">{t('بضاعتك اللي اتسلمت للعملاء')}</h2><p className="hint">{t('لكل فرع: قيمة البضاعة، واللي استلمه فعلًا، والباقي له. رسوم التوصيل والعمولة مش بتتخصم من هنا.')}</p>
    <PeriodForm busy={desk.busy} onShow={(from, to) => desk.read(async () => { setGoods(null); setGoods(parseGoods(await session.request(`merchant/goods-statement?from=${from}&to=${to}`))); })} />
    <RecoveryStatus {...desk} />
    {!goods && desk.busy && <Skeleton rows={1} />}
    {goods && (goods.branches.length ? <><GoodsTable rows={goods.branches} /><p className="small-note">{t('المرتجع المقبول ظاهر لوحده، ومش متخصم من الباقي. «تحت المراجعة» معناها إن في قيد اتصحح والمالية بتراجعه.')}</p></> : <Empty icon="ledger" title={t('مفيش بضاعة اتسلمت في الفترة دي')}>{t('جرّب فترة أطول.')}</Empty>)}</section>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('كشف البضاعة')} roles={['MERCHANT']}>{(session, expired) => <><LiveShopStatement session={session} expired={expired} /><OwnCommissionSection session={session} expired={expired} /><GoodsStatement session={session} expired={expired} /></>}</SessionGate>; }
