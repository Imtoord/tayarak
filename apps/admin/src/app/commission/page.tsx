'use client';
import Link from 'next/link';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { useI18n, useT } from '../../l10n/provider';
import { type AccountRow, balanceWords, type CommissionPage, foundShops, mayReverse, monthTotals, parseCommission, paymentFrom, percentFrom, percentText, rateLine, refusedWords, type ShopAccount, type ShopRate, type VehicleRate, type WaitingEntry, waitingKinds, waiverFrom } from '../commission.mjs';
import EditForm, { Field } from '../edit-form';
import { AskForm, useAsk } from '../inline-ask';
import { accepted, unscaled, vehicleKinds, vendorCategories } from '../management.mjs';
import RecoveryStatus from '../recovery-status';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import ShopAccountView from '../shop-account';
import { Badge, Empty, Icon, PageHead, Refresh, RowOpen, Segments, Skeleton, useNavCount } from '../ui';
import { useRecovery } from '../use-recovery';
import type { WebSession } from '../web-session.mjs';

/**
 * «العمولة» (owner, 25 December 2026): everything the platform takes, on one page. Each shop's own percentage, the
 * percentage of deliveries and of rides for each vehicle, what came in this month and what is still owed.
 */
type View = 'SHOPS' | 'DELIVERY' | 'RIDES' | 'WAITING';
type Desk = ReturnType<typeof useRecovery>;

function PercentForm({ current, busy, hint, onSave, onCancel }: { current: { commissionBps: number; version: number }; busy: boolean; hint: string; onSave: (body: ReturnType<typeof percentFrom>) => void; onCancel: () => void }) {
  const t = useT();
  return <EditForm submit={t('حفظ النسبة')} busy={busy} onCancel={onCancel} onSave={(values, reason) => onSave(percentFrom(values, current.version, reason))}><Field name="commission" label={t('النسبة %')} value={unscaled(current.commissionBps, 100)} hint={hint} /></EditForm>;
}

function ShopDetail({ session, expired, shop, page, desk, load, reads }: { session: WebSession; expired: () => void; shop: ShopRate; page: CommissionPage; desk: Desk; load: () => Promise<void>; reads: number }) {
  const { t, money, date } = useI18n(), asking = useAsk(), locked = desk.busy || desk.uncertain;
  const [mode, setMode] = useState<'' | 'rate' | 'payment' | 'waiver'>(''), [account, setAccount] = useState<ShopAccount | null>(null);
  const path = `commission/shops/${encodeURIComponent(shop.branchId)}`, owed = shop.outstandingPiasters;
  // A refusal reads the page again and leaves the form with what was typed in it.
  const next = { done: () => setMode(''), reload: load };
  const reversal = (row: AccountRow) => page.canPay && mayReverse(row) && <><button disabled={locked} onClick={() => asking.open({ id: row.id, field: 'note', label: t('ليه القيد ده غلط؟'), submit: t('اطلب إلغاؤه'), send: reason => desk.send(`commission/entries/${encodeURIComponent(row.id)}/reversal`, { reason }, t('طلب الإلغاء اتسجل. موظف تاني لازم يأكده.'), next) })}>{t('إلغاء القيد')}</button><AskForm asking={asking} id={row.id} busy={locked} /></>;
  return <><dl className="finance-balances"><div><dt>{t('نسبة المحل')}</dt><dd>{percentText(shop.commissionBps)}</dd></div><div className="grand"><dt>{t(balanceWords(owed))}</dt><dd><bdi>{money(Math.abs(owed))}</bdi></dd></div></dl>
    {mode === '' && <div className="button-row">{page.canSet && <button className="primary" disabled={locked} onClick={() => setMode('rate')}>{t('تغيير النسبة')}</button>}
      {page.canPay && <button disabled={locked || owed <= 0} onClick={() => setMode('payment')}>{t('المحل دفع')}</button>}{page.canPay && <button disabled={locked || owed <= 0} onClick={() => setMode('waiver')}>{t('إعفاء من مبلغ')}</button>}</div>}
    {mode === 'rate' && <PercentForm current={shop} busy={locked} hint={t('من تمن البضاعة بعد خصم المحل. على الطلبات الجديدة بس.')} onCancel={() => setMode('')} onSave={body => desk.send(path, body, t('نسبة المحل اتغيّرت. الطلبات الجديدة هتمشي عليها.'), next, 'PUT')} />}
    {mode === 'payment' && <EditForm submit={t('سجّل الدفعة')} busy={locked} reason="" onCancel={() => setMode('')} onSave={values => desk.send(`${path}/payments`, paymentFrom(values, owed), t('الدفعة اتسجلت واتخصمت من اللي على المحل. موظف تاني يأكدها.'), next)}>
      <Field name="amount" label={t('المبلغ بالجنيه')} value={unscaled(owed, 100)} /><Field name="reference" decimal={false} label={t('رقم الإيصال أو التحويل')} /><Field name="note" decimal={false} required={false} label={t('ملاحظة (اختياري)')} /></EditForm>}
    {mode === 'waiver' && <EditForm submit={t('اطلب الإعفاء')} busy={locked} onCancel={() => setMode('')} onSave={(values, reason) => desk.send(`${path}/waivers`, waiverFrom(values, owed, reason), t('طلب الإعفاء اتسجل. هيتحسب لما موظف تاني يأكده.'), next)}><Field name="amount" label={t('المبلغ بالجنيه')} /></EditForm>}
    <ShopAccountView session={session} expired={expired} branchId={shop.branchId} refreshed={reads} onRead={setAccount} rowActions={reversal} />
    {!!account?.rates.length && <details><summary>{t('تغييرات النسبة ({count})', { count: account.rates.length })}</summary><ul className="line-items">{account.rates.map(row => <li key={row.version}><span>{t(rateLine(row))}<small className="muted"> {row.since && date(row.since, 'dateTime')} • <bdi>{row.setBy}</bdi></small></span><span>{row.reason}</span></li>)}</ul></details>}</>;
}

function Shops({ session, expired, page, desk, load, reads }: { session: WebSession; expired: () => void; page: CommissionPage; desk: Desk; load: () => Promise<void>; reads: number }) {
  const { t, money, signedMoney, date } = useI18n(), [find, setFind] = useState(''), [opened, setOpened] = useState('');
  const rows = foundShops(page.shops, find);
  if (!page.shops.length) return <Empty icon="store" title={t('مفيش محلات في المنطقة دي')} />;
  return <>{page.shops.length > 6 && <div className="filter-row"><label className="find"><Icon name="search" /><span className="visually-hidden">{t('اسم المحل')}</span><input type="search" value={find} onChange={event => setFind(event.target.value)} placeholder={t('اسم المحل')} /></label></div>}
    {!rows.length ? <Empty icon="search" title={t('مفيش محل بالاسم ده')} /> : <div className="table-card"><table className="data-table stack"><caption className="visually-hidden">{t('نسبة كل محل واللي عليه')}</caption>
      <thead><tr><th scope="col">{t('المحل')}</th><th scope="col">{t('النسبة')}</th><th scope="col">{t('عمولة الشهر ده')}</th><th scope="col">{t('الرصيد')}</th><th scope="col">{t('آخر دفعة')}</th><th scope="col"><span className="visually-hidden">{t('فتح')}</span></th></tr></thead>
      <tbody>{rows.map(shop => { const open = opened === shop.branchId; return <Fragment key={shop.branchId}><tr data-current={open || undefined}>
        <td className="cell-wide"><strong>{shop.name}</strong><small>{shop.label} • {t(vendorCategories[shop.category as keyof typeof vendorCategories])}{!shop.isActive && ` • ${t('مقفول')}`}</small></td>
        <td data-label={t('النسبة')}><Badge tone={shop.commissionBps ? 'info' : 'neutral'}>{percentText(shop.commissionBps)}</Badge></td>
        <td data-label={t('عمولة الشهر ده')}><bdi>{signedMoney(shop.monthPiasters)}</bdi></td>
        <td data-label={t(balanceWords(shop.outstandingPiasters))}><strong><bdi>{money(Math.abs(shop.outstandingPiasters))}</bdi></strong>{shop.outstandingPiasters < 0 && <small>{t(balanceWords(shop.outstandingPiasters))}</small>}</td>
        <td className={shop.lastPaidAt ? 'muted' : 'cell-none muted'} data-label={t('آخر دفعة')}>{shop.lastPaidAt ? date(shop.lastPaidAt, 'date') : '—'}</td>
        <td className="cell-actions"><RowOpen open={open} label={t('عمولة {shop}', { shop: `${shop.name} ${shop.label}` })} onClick={() => setOpened(open ? '' : shop.branchId)} /></td></tr>
        {open && <tr className="row-detail"><td colSpan={6}><ShopDetail session={session} expired={expired} shop={shop} page={page} desk={desk} load={load} reads={reads} /></td></tr>}</Fragment>; })}</tbody></table></div>}</>;
}

function Vehicles({ region, service, rows, canSet, desk, load }: { region: string; service: 'delivery' | 'rides'; rows: VehicleRate[]; canSet: boolean; desk: Desk; load: () => Promise<void> }) {
  const { t, date } = useI18n(), [editing, setEditing] = useState(''), locked = desk.busy || desk.uncertain;
  return <><p className="small-note">{service === 'delivery' ? t('النسبة دي من رسوم التوصيل: طلبات المحلات والطرود و«اطلب أي حاجة».') : t('النسبة دي من أجرة المشوار.')}</p>
    <div className="statement-layout">{Object.entries(vehicleKinds).map(([kind, label]) => { const row = rows.find(r => r.vehicleType === kind); return <article className="case-card" key={kind}>
      <header><div><h3>{t(label)}</h3><p>{row?.since ? t('من {at}', { at: date(row.since, 'dateTime') }) : t('المركبة دي لسه ملهاش سعر')}</p></div><Badge tone={row ? 'info' : 'neutral'}>{row ? percentText(row.commissionBps) : t('من غير سعر')}</Badge></header>
      {row && editing === kind ? <PercentForm current={row} busy={locked} hint={t('على الطلبات الجديدة بس. باقي السعر زي ما هو.')} onCancel={() => setEditing('')} onSave={body => desk.send(`commission/regions/${encodeURIComponent(region)}/${service}/${kind}`, body, t('النسبة اتغيّرت. الطلبات الجديدة هتمشي عليها.'), { done: () => setEditing(''), reload: load }, 'PUT')} />
        : canSet && (row ? <button disabled={locked} onClick={() => setEditing(kind)}>{t('تغيير النسبة')}</button> : <Link className="button" href={service === 'delivery' ? '/pricing' : '/rides'}>{t('حط السعر الأول')}</Link>)}</article>; })}</div></>;
}

function Waiting({ rows, canPay, desk, load }: { rows: WaitingEntry[]; canPay: boolean; desk: Desk; load: () => Promise<void> }) {
  const { t, money, date } = useI18n(), asking = useAsk(), locked = desk.busy || desk.uncertain;
  if (!rows.length) return <Empty icon="check" title={t('مفيش حاجة مستنية تأكيد')}>{t('أي دفعة أو إعفاء بيسجله موظف بيظهر هنا لحد ما موظف تاني يأكده.')}</Empty>;
  const answer = (row: WaitingEntry, body: Record<string, unknown>, text: string) => desk.send(`commission/entries/${encodeURIComponent(row.id)}/answer`, body, text, load);
  return <>{rows.map(row => <article className="case-card" key={row.id}><header><div><h3>{t(waitingKinds[row.kind])} • <bdi>{money(row.amountPiasters)}</bdi></h3><p>{row.shop} • {row.label}</p></div><Badge tone="warning">{row.kind === 'PAYMENT' ? t('محسوب • مستني تأكيد') : t('مستني تأكيد')}</Badge></header>
    <p>{t('سجّله {name} • {at}', { name: `\u2068${row.recordedBy}\u2069`, at: date(row.recordedAt, 'dateTime') })}</p>{row.evidenceReference && <p>{t('إيصال {reference}', { reference: row.evidenceReference })}</p>}{row.note && <p>{row.note}</p>}
    {canPay && (row.mine ? <p className="info-note" role="note">{t('إنت اللي سجلته، فموظف تاني لازم يأكده.')}</p> : <div className="button-row"><button className="primary" disabled={locked} onClick={() => answer(row, { answer: 'CONFIRMED' }, t('اتأكد واتسجل.'))}>{row.kind === 'PAYMENT' ? t('الفلوس وصلت') : t('موافق')}</button>
      <button disabled={locked} onClick={() => asking.open({ id: row.id, field: 'note', label: t('إيه المشكلة؟'), submit: t('ارفض'), send: note => answer(row, { answer: 'DISPUTED', note }, t(refusedWords[row.kind])) })}>{row.kind === 'PAYMENT' ? t('الفلوس ماوصلتش') : t('رفض')}</button></div>)}
    <AskForm asking={asking} id={row.id} busy={locked} /></article>)}</>;
}

function Commission({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const { t, signedMoney } = useI18n(), desk = useRecovery(session, expired, accepted), { read } = desk;
  // `reads` tells an open shop's account that the page was read again, by the round button or after a step.
  const [page, setPage] = useState<CommissionPage | null>(null), [reads, setReads] = useState(0), [view, setView] = useState<View>('SHOPS');
  const load = useCallback(async () => { setPage(parseCommission(await session.request(`commission/regions/${encodeURIComponent(region)}`))); setReads(n => n + 1); }, [session, region]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(load); }, [load]);
  const mineToAnswer = page?.canPay ? page.waiting.filter(row => !row.mine).length : 0, totals = page && monthTotals(page.month);
  useNavCount('/commission', page ? mineToAnswer : null);
  return <><Refresh busy={desk.busy} onClick={() => read(load)} />
    <PageHead title={t('العمولة')} more={<><p>{t('كل محل ليه نسبة لوحده، وبتبدأ من 0% لحد ما تغيّرها. النسبة الجديدة على الطلبات اللي بتتعمل بعدها بس.')}</p><p>{t('المحل بياخد تمن بضاعته كامل من المندوب، والعمولة بتتكتب عليه لما الطلب يتسلم، وبيدفعها لطيارك لوحدها.')}</p><p>{t('المرتجع اللي المحل رجّع فلوسه للعميل بتتشال عمولته لوحدها.')}</p><p>{t('الدفعة بيسجلها موظف وبيأكدها موظف تاني. الإعفاء والإلغاء مش بيتحسبوا غير بعد التأكيد.')}</p></>} />
    <RecoveryStatus {...desk} />{!page && desk.busy && <Skeleton />}
    {page && totals && <><section className="kpis" aria-label={t('عمولة الشهر ده')}>
      <article className="kpi"><span>{t('عمولة الشهر ده')}</span><strong className="good"><bdi>{signedMoney(totals.total)}</bdi></strong></article>
      <article className="kpi"><span>{t('من التوصيل')}</span><strong><bdi>{signedMoney(totals.delivery)}</bdi></strong></article>
      <article className="kpi"><span>{t('من المشاوير')}</span><strong><bdi>{signedMoney(page.month.ridesPiasters)}</bdi></strong></article>
      <article className="kpi"><span>{t('من المحلات')}</span><strong><bdi>{signedMoney(page.month.shopsPiasters)}</bdi></strong></article>
      <article className="kpi"><span>{t('لسه على المندوبين')}</span><strong><bdi>{signedMoney(page.outstanding.ridersPiasters)}</bdi></strong></article>
      <article className="kpi"><span>{t('لسه على المحلات')}</span><strong><bdi>{signedMoney(page.outstanding.shopsPiasters)}</bdi></strong></article></section>
      <div className="filter-row"><Segments<View> label={t('العمولة')} value={view} disabled={desk.busy || desk.uncertain} onChange={setView} options={[{ value: 'SHOPS', label: t('المحلات') }, { value: 'DELIVERY', label: t('التوصيل') }, { value: 'RIDES', label: t('المشاوير') }, { value: 'WAITING', label: page.waiting.length ? t('مستني تأكيد ({count})', { count: page.waiting.length }) : t('مستني تأكيد') }]} /></div>
      {view === 'SHOPS' && <Shops session={session} expired={expired} page={page} desk={desk} load={load} reads={reads} />}
      {view === 'DELIVERY' && <Vehicles key="delivery" region={region} service="delivery" rows={page.delivery} canSet={page.canSet} desk={desk} load={load} />}
      {view === 'RIDES' && <Vehicles key="rides" region={region} service="rides" rows={page.rides} canSet={page.canSet} desk={desk} load={load} />}
      {view === 'WAITING' && <Waiting rows={page.waiting} canPay={page.canPay} desk={desk} load={load} />}</>}</>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('العمولة')} roles={['ADMIN', 'SUPER_ADMIN', 'FINANCE']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <Commission session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>; }
