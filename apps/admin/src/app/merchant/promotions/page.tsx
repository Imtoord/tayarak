'use client';
import { useI18n, useT } from '../../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { accepted, parseProducts, parseVendors, type Product } from '../../management.mjs';
import { offerPercent } from '../../menu.mjs';
import { consequence, describeRule, merchantAnswers, parseMerchantPromotions, type Promotion, promotionStates, usageLine } from '../../promotions.mjs';
import RecoveryStatus from '../../recovery-status';
import SessionGate from '../../session-gate';
import { Badge, Empty, Icon, PageHead, Skeleton } from '../../ui';
import { useRecovery } from '../../use-recovery';
import type { WebSession } from '../../web-session.mjs';

/** The promotions a shop pays for: it accepts or declines a draft, and sees what it has given so far. */
function ShopPromotions({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, date } = useI18n();
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [rows, setRows] = useState<Promotion[] | null>(null), [asking, setAsking] = useState(''), [note, setNote] = useState('');
  const load = useCallback(async () => { setAsking(''); setRows(parseMerchantPromotions(await session.request('merchant/promotions'))); }, [session]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(load); }, [load]);
  const answer = (row: Promotion, accept: boolean) => { desk.send(`merchant/promotions/${encodeURIComponent(row.id)}/decision`, { expectedVersion: row.version, accept, ...(note.trim() ? { note: note.trim() } : {}) }, accept ? t('وافقت على العرض. الإدارة هتشغّله.') : t('رفضت العرض، ومش هيشتغل على فرعك.'), load); setNote(''); };
  return <><PageHead title={t('عروض فروعك')} actions={<button disabled={desk.busy} onClick={() => read(load)}><Icon name="refresh" /><span className="label">{t('تحديث')}</span></button>}>{t('العروض اللي فرعك بيتحمل خصمها. مفيش عرض بيشتغل على حسابك من غير موافقتك.')}</PageHead>
    <RecoveryStatus {...desk} />{!rows && desk.busy && <Skeleton />}
    {rows && !rows.length && <Empty title={t('مفيش عروض على حساب فروعك')} />}
    <section className="statement-layout" aria-label={t('العروض')}>{rows?.map(row => { const state = promotionStates[row.status]; return <article className="case-card" key={row.id}>
      <header><div><h3 dir="ltr">{row.code}</h3><p>{row.branchLabel} • {t(describeRule(row))}</p></div><Badge tone={state.tone}>{t(state.label)}</Badge></header>
      <p>{t('من {from} لحد {to} • {perCustomer} مرة للعميل • لحد {total} طلب', { from: date(row.startsAt, 'dateTime'), to: date(row.endsAt, 'dateTime'), perCustomer: row.perCustomerLimit, total: row.totalLimit })}</p>
      <p>{t(usageLine(row))}</p>
      {row.merchantAnswer && <p><Badge tone={merchantAnswers[row.merchantAnswer].tone}>{t(merchantAnswers[row.merchantAnswer].label)}</Badge></p>}
      {row.status === 'DRAFT' && (asking === row.id ? <div className="edit-form" role="alertdialog" aria-labelledby={`ask-${row.id}`}>
          <p id={`ask-${row.id}`}>{t(consequence('accept', row))} {t('الخصم ده بيتخصم من فلوس منتجاتك، مش من طيارك. أي تعديل في الشروط بيرجع يسألك تاني.')}</p>
          <label>{t('ملاحظة للإدارة (اختياري)')}<input value={note} onChange={event => setNote(event.target.value)} maxLength={500} autoComplete="off" /></label>
          <div className="button-row"><button className="primary" disabled={locked} onClick={() => answer(row, true)}>{t('موافق أتحمل الخصم')}</button><button disabled={locked} onClick={() => answer(row, false)}>{t('مش موافق')}</button><button disabled={locked} onClick={() => setAsking('')}>{t('رجوع')}</button></div></div>
        : <div className="button-row"><button className="primary" disabled={locked} onClick={() => { setNote(''); setAsking(row.id); }}>{row.merchantAnswer ? t('غيّر ردك') : t('رد على العرض')}</button></div>)}
      {row.status === 'ACTIVE' && <p className="small-note">{t('عايز توقفه؟ كلّم المساعدة والإدارة هتوقفه.')}</p>}
    </article>; })}</section></>;
}
/**
 * «منتجات عليها عرض» (design v5): every product of the shop's branches with a price before the offer. The customer pays
 * the price; the old one is only shown struck out. The offer is changed on the product, in «المنيو».
 */
function ProductDeals({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, money, date } = useI18n();
  const desk = useRecovery(session, expired, accepted), { read } = desk;
  const [rows, setRows] = useState<(Product & { branch: string })[] | null>(null);
  const load = useCallback(async () => {
    const branches: { id: string; label: string }[] = [];
    for (let cursor = ''; ;) { const page = parseVendors(await session.request(`vendors${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`)); branches.push(...page.flatMap(vendor => vendor.branches)); if (page.length < 50) break; cursor = page[page.length - 1].id; }
    const found: (Product & { branch: string })[] = [];
    for (const branch of branches.slice(0, 10)) for (let cursor = ''; ;) {
      const page = parseProducts(await session.request(`branches/${encodeURIComponent(branch.id)}/products${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`));
      found.push(...page.filter(row => row.wasPricePiasters).map(row => ({ ...row, branch: branch.label })));
      if (page.length < 50 || found.length > 200) break; cursor = page[page.length - 1].id;
    }
    setRows(found);
  }, [session]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(load); }, [load]);
  return <section className="screen-part" aria-labelledby="product-deals"><div className="section-head"><h2 id="product-deals">{t('منتجات عليها عرض')}</h2><Link className="button outline" href="/catalog">{t('عدّل العروض من المنيو')}</Link></div>
    <RecoveryStatus {...desk} />
    {rows && !rows.length && <Empty title={t('مفيش منتجات عليها عرض')}>{t('من «المنيو» اكتب للمنتج «السعر قبل العرض».')}</Empty>}
    {!!rows?.length && <div className="table-card"><table className="data-table stack"><thead><tr><th scope="col">{t('المنتج')}</th><th scope="col">{t('السعر قبل')}</th><th scope="col">{t('السعر دلوقتي')}</th><th scope="col">{t('الخصم')}</th><th scope="col">{t('بينتهي')}</th><th scope="col">{t('الحالة')}</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.id}><td className="cell-wide"><strong>{row.name}</strong><small>{row.branch}</small></td><td><s className="muted"><bdi>{money(row.wasPricePiasters!)}</bdi></s></td><td><strong className="red-text"><bdi>{money(row.pricePiasters)}</bdi></strong></td>
        <td><Badge tone="danger">{t('{percent}%', { percent: offerPercent(row.wasPricePiasters!, row.pricePiasters) })}</Badge></td><td>{row.offerEndsAt ? date(row.offerEndsAt, 'dateTime') : t('مفتوح')}</td>
        <td><Badge tone={row.isAvailable && row.isApproved ? 'success' : 'neutral'}>{!row.isApproved ? t('مستني مراجعة الإدارة') : row.isAvailable ? t('متاح') : t('متوقف')}</Badge></td></tr>)}</tbody></table></div>}
    <p className="small-note">{t('العرض بيظهر للعميل في تبويب «عروض» وعلى صفحة محلك. سعر المنتج بعد العرض هو اللي العميل بيدفعه.')}</p></section>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('عروض فروعك')} roles={['MERCHANT']}>{(session, expired) => <><ShopPromotions session={session} expired={expired} /><ProductDeals session={session} expired={expired} /></>}</SessionGate>; }
