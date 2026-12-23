'use client';
import { msg } from '../../l10n/text.mjs';
import { useI18n, useT } from '../../l10n/provider';
import { Fragment, useCallback, useEffect, useState } from 'react';
import RecoveryStatus from '../recovery-status';
import { type Cancellation, cancellationPlan, caseStates, parseCancellation, parsePage, reasonLabels, recoveryFigures, type RecoveryPage, type ReturnCase, sandboxList } from '../recovery.mjs';
import { orderCode } from '../payments.mjs';
import ReturnCaseCard from '../return-case';
import SessionGate from '../session-gate';
import { placeName } from '../names.mjs';
import LiveReturns from '../live-returns';
import RegionScope from '../region-scope';
import { Badge, Empty, PageHead, Refresh, RowOpen, Segments, Skeleton } from '../ui';
import { readCases, useRecovery } from '../use-recovery';
import type { WebSession } from '../web-session.mjs';
import ReturnPolicy from './return-policy';

type Tab = 'CANCELLATIONS' | 'CASES' | 'POLICY';
type View = 'OPEN' | 'CLOSED';
const branchStates: Record<string, string> = { PENDING: msg('طلب جديد'), ACCEPTED: msg('مقبول'), PREPARING: msg('بيتجهز'), READY: msg('جاهز'), PICKED_UP: msg('مع المندوب'), DELIVERED: msg('اتسلم للعميل'), RETURN_REQUESTED: msg('راجع للفرع'), RETURNED: msg('رجع'), CANCELLED: msg('اتلغى'), DISPUTED: msg('نزاع') };
const requestStates: Record<string, string> = { REQUESTED: msg('جديد • محتاج قرار'), PROCESSING: msg('مستني رجوع البضاعة'), DISPUTED: msg('نزاع'), RESOLVED: msg('اتقفل') };

function CancellationCard({ row, busy, locked, onProcess, onRecheck }: { row: Cancellation; busy: boolean; locked: boolean; onProcess: (note: string, goodsWithRider: Record<string, boolean>) => void; onRecheck: () => void }) {
  const { t, money } = useI18n();
  const [open, setOpen] = useState(row.canProcess), [confirmed, setConfirmed] = useState(false), [holder, setHolder] = useState<Record<string, boolean>>({}), unclear = row.branches.filter(branch => branch.handoverUnclear), plan = cancellationPlan(row, holder);
  return <article className="case-card"><header><div><h3>{row.branches.length === 1 ? t('إلغاء طلب من محل واحد') : t('إلغاء طلب من {count} محلات', { count: row.branches.length })}</h3><p>{row.requestedAtCairo}</p></div><Badge tone={row.status === 'REQUESTED' ? 'danger' : row.status === 'RESOLVED' ? 'success' : 'warning'}>{t(requestStates[row.status] ?? row.status)}</Badge></header>
    <blockquote>{row.customerReason}</blockquote>
    {row.otherMastersWaiting > 0 && <p className="portal-error">{row.riderName ? t('مسار {rider} متوقف، ومعاه {count} طلب لعملاء تانيين مستنيين القرار ده.', { rider: row.riderName, count: row.otherMastersWaiting }) : t('مسار المندوب متوقف، ومعاه {count} طلب لعملاء تانيين مستنيين القرار ده.', { count: row.otherMastersWaiting })}</p>}
    <ul className="line-items">{row.branches.map(branch => <li key={branch.vendorOrderId}><span>{branch.label}</span><small>{t(branchStates[branch.status] ?? branch.status)}</small><bdi>{money(branch.itemTotalPiasters)}</bdi></li>)}</ul>
    <p className="case-total"><span>{t('قيمة المنتجات')}</span><bdi>{money(row.productsTotalPiasters)}</bdi></p><p className="case-total muted"><span>{t('رسوم التوصيل (منفصلة)')}</span><bdi>{money(row.deliveryFeePiasters)}</bdi></p>
    {row.routeStillFrozen && <div className="portal-error"><p>{t('باقي المسار لسه متوقف لأن البضاعة الراجعة مع المندوب بتعدي حمولته. هيكمل أول ما يرجعها.')}</p><button disabled={busy || locked} onClick={onRecheck}>{t('إعادة فحص المسار')}</button></div>}
    {row.canProcess && !open && <button className="primary" disabled={busy || locked} onClick={() => setOpen(true)}>{t('مراجعة الإلغاء')}</button>}
    {row.canProcess && open && <form className="case-actions" onSubmit={event => { event.preventDefault(); onProcess(String(new FormData(event.currentTarget).get('note')).trim(), holder); }}>
      {unclear.map(branch => <fieldset key={branch.vendorOrderId}><legend>{branch.label}: {t('الفرع سجّل إنه سلّم، والمندوب ماأكدش. اسأل الاتنين: البضاعة فين؟')}</legend><label className="check"><input type="radio" name={`holder:${branch.vendorOrderId}`} required onChange={() => setHolder({ ...holder, [branch.vendorOrderId]: true })} />{t('مع المندوب')}</label><label className="check"><input type="radio" name={`holder:${branch.vendorOrderId}`} required onChange={() => setHolder({ ...holder, [branch.vendorOrderId]: false })} />{t('لسه في الفرع')}</label></fieldset>)}
      <h4>{t('اللي هيحصل بعد التأكيد')}</h4><ul className="effects">{plan.delivered ? <li>{t('الطلب اتسلم بالفعل، فالتسليم هيفضل محفوظ وهيتفتح {count} سجل مرتجع للفروع.', { count: plan.returns })}</li> : <><li>{plan.stopped ? t('{count} فرع لسه مسلّمش هيقف تجهيزه.', { count: plan.stopped }) : t('مفيش فروع لسه بتجهز.')}</li><li>{plan.collected ? t('{count} فرع بضاعته مع المندوب وهيتفتح له سجل مرتجع.', { count: plan.collected }) : t('مفيش بضاعة مع المندوب.')}</li><li>{t('الطلب هيتشال من المسار، وطلبات العملاء التانيين هتفضل زي ما هي.')}</li></>}<li>{t('مفيش استرداد أو تحويل بيتسجل من هنا.')}</li></ul>
      <label>{t('ملاحظة القرار')}<textarea name="note" required maxLength={500} rows={3} placeholder={t('من غير أرقام أو بيانات شخصية')} /></label>
      <label className="check"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />{t('راجعت حالة كل فرع وموافق على الخطوات دي.')}</label>
      <div className="button-row"><button className="primary" disabled={busy || locked || !confirmed}>{t('تأكيد الإلغاء')}</button><button type="button" disabled={busy} onClick={() => setOpen(false)}>{t('رجوع')}</button></div></form>}
  </article>;
}

type Figures = ReturnType<typeof recoveryFigures> & { more: boolean };
function Recovery({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, money } = useI18n();
  const desk = useRecovery(session, expired), { read } = desk, off = desk.busy || desk.uncertain;
  const [tab, setTab] = useState<Tab>('CANCELLATIONS'), [view, setView] = useState<View>('OPEN'), [opened, setOpened] = useState('');
  const [requests, setRequests] = useState<RecoveryPage<Cancellation> | null>(null), [cases, setCases] = useState<RecoveryPage<ReturnCase> | null>(null), [figures, setFigures] = useState<Figures | null>(null);
  // B7: the synthetic recovery desk is off; real-order returns below still work.
  const [sandboxOff, setSandboxOff] = useState(false), [round, setRound] = useState(0);
  const readRequests = useCallback((nextView: View, before?: string | null) => sandboxList(async () => parsePage(await session.request(`admin/recovery/cancellations?view=${nextView}${before ? `&before=${encodeURIComponent(before)}` : ''}`), parseCancellation)), [session]);
  const load = useCallback(async (nextTab: Tab, nextView: View, before?: string | null) => {
    if (nextTab === 'POLICY') return;
    if (!before) { setRequests(null); setCases(null); setOpened(''); }
    // The open rows of both lists are read together: the tiles count them, whichever list is on screen.
    if (nextView === 'OPEN' && !before) {
      const one = await readRequests('OPEN'), two = one && await sandboxList(() => readCases(session, 'admin/recovery/cases', 'OPEN'));
      setSandboxOff(!one || !two); if (!one || !two) { setFigures(null); return; }
      setRequests(one); setCases(two); setFigures({ ...recoveryFigures(one.items, two.items), more: !!(one.nextBefore || two.nextBefore) }); return;
    }
    if (nextTab === 'CASES') { const page = await sandboxList(() => readCases(session, 'admin/recovery/cases', nextView, before)); setSandboxOff(!page); if (page) setCases(old => before && old ? { ...page, items: [...old.items, ...page.items] } : page); }
    else { const page = await readRequests(nextView, before); setSandboxOff(!page); if (page) setRequests(old => before && old ? { ...page, items: [...old.items, ...page.items] } : page); }
  }, [session, readRequests]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(() => load('CANCELLATIONS', 'OPEN')); }, [load]);
  const go = (nextTab: Tab, nextView: View) => { setTab(nextTab); setView(nextView); read(() => load(nextTab, nextView)); };
  const reload = () => load(tab, view), page = tab === 'CASES' ? cases : requests;
  const toggle = (id: string) => setOpened(opened === id ? '' : id);
  return <>{tab !== 'POLICY' && <Refresh busy={desk.busy} onClick={() => { setRound(count => count + 1); read(reload); }} />}
    <PageHead title={t('من الإلغاء لحد ما البضاعة ترجع')} more={t('مفيش استرداد أو تحويل بيتسجل من هنا.')}>{t('كل إلغاء بيوقف المسار لحد ما يتراجع. هنا بتفك المسار لباقي العملاء وتتابع البضاعة الراجعة.')}</PageHead>
    {figures && !sandboxOff && <section className="kpis" aria-label={t('أرقام الإلغاءات والمرتجعات')}>
      <article className="kpi"><span>{t('طلبات إلغاء مفتوحة')}</span><strong>{figures.cancellations}</strong></article>
      <article className="kpi" data-hot={figures.mine > 0 || undefined}><span>{t('محتاجة قرارك')}</span><strong>{figures.mine}</strong></article>
      <article className="kpi"><span>{t('مرتجعات ونزاعات مفتوحة')}</span><strong>{figures.cases}</strong></article>
      <article className="kpi"><span>{t('بضاعة راجعة مع مندوبين')}</span><strong>{figures.withRider}</strong></article></section>}
    {figures?.more && !sandboxOff && <p className="small-note">{t('الأرقام من السجلات الظاهرة بس، وفي سجلات أقدم لسه ماتحملتش.')}</p>}
    <div className="filter-row"><Segments<Tab> label={t('القسم')} value={tab} disabled={desk.busy} options={[{ value: 'CANCELLATIONS', label: t('طلبات الإلغاء') }, { value: 'CASES', label: t('المرتجعات والنزاعات') }, ...(session.actor?.role === 'SUPPORT' ? [] : [{ value: 'POLICY' as const, label: t('سياسة الإرجاع') }])]} onChange={next => go(next, 'OPEN')} />
      {tab !== 'POLICY' && !sandboxOff && <Segments<View> label={t('الحالة')} value={view} disabled={desk.busy} options={[{ value: 'OPEN', label: t('مفتوحة') }, { value: 'CLOSED', label: t('مقفولة') }]} onChange={next => go(tab, next)} />}</div>
    {session.actor?.role === 'SUPPORT' && <p className="info-note">{t('حساب خدمة العملاء بيشوف السجل بس. القرار للإدارة.')}</p>}
    <RecoveryStatus {...desk} />
    {tab === 'POLICY' ? null : sandboxOff ? <p className="info-note">{t('قسم الطلبات التجريبية مش شغال هنا. مرتجعات الطلبات الحقيقية تحت في «مرتجعات الطلبات الحقيقية».')}</p> : <>
      {!page && desk.busy && <Skeleton />}
      {page && !page.items.length && <Empty icon="returns" title={tab === 'CASES' ? t('مفيش مرتجعات هنا') : t('مفيش طلبات إلغاء هنا')}>{view === 'OPEN' ? t('كل حاجة متقفلة في مناطقك.') : undefined}</Empty>}
      {page && page.items.length > 0 && <div className="table-card"><table className="data-table stack"><caption className="visually-hidden">{tab === 'CASES' ? t('المرتجعات والنزاعات') : t('طلبات الإلغاء')}</caption>
        <thead><tr><th scope="col">{t('الطلب')}</th><th scope="col">{t('النوع')}</th><th scope="col">{t('اللي حصل')}</th><th scope="col">{t('الفلوس')}</th><th scope="col">{t('واقفة عند')}</th><th scope="col"><span className="visually-hidden">{t('الخطوة')}</span></th></tr></thead>
        <tbody>{tab === 'CASES'
          ? cases?.items.map(row => { const state = caseStates[row.state], open = opened === row.id, code = orderCode(row.orderId); return <Fragment key={`${row.id}:${row.version}`}><tr data-current={open || undefined}>
            <td><strong dir="ltr">{code}</strong><small>{row.openedAtCairo}</small></td>
            <td><Badge tone={row.origin === 'CANCELLATION' ? 'neutral' : 'warning'}>{row.origin === 'CANCELLATION' ? t('مرتجع إلغاء قبل التسليم') : t('مشكلة بعد التسليم')}</Badge></td>
            <td className="cell-wide">{t(reasonLabels[row.reason])}<small>{placeName(row.vendorName, row.branchLabel)}</small></td>
            <td data-label={t('قيمة البضاعة')}><bdi>{money(row.goodsPiasters)}</bdi><small>{t('قيمة البضاعة في السجل')}</small></td>
            <td><Badge tone={state.tone}>{t(state.label)}</Badge></td>
            <td className="cell-actions">{row.actions.length && !open ? <button className="primary" aria-expanded={false} aria-label={t('{action}: طلب {code}', { action: t('خد قرار'), code })} onClick={() => toggle(row.id)}>{t('خد قرار')}</button> : <RowOpen open={open} label={t('{action}: طلب {code}', { action: row.actions.length ? t('خد قرار') : t('التفاصيل'), code })} onClick={() => toggle(row.id)} />}</td></tr>
            {open && <tr className="row-detail"><td colSpan={6}><ReturnCaseCard row={row} busy={desk.busy} locked={desk.uncertain} onStep={(item, step) => desk.send(`admin/recovery/cases/${item.id}/events`, { expectedVersion: item.version, ...step, confirm: true }, t('القرار اتسجل.'), reload)} /></td></tr>}</Fragment>; })
          : requests?.items.map(row => { const open = opened === row.id, code = orderCode(row.orderId); return <Fragment key={`${row.id}:${row.orderVersion}`}><tr data-current={open || undefined}>
            <td><strong dir="ltr">{code}</strong><small>{row.requestedAtCairo}</small></td>
            <td>{row.branches.length === 1 ? t('إلغاء طلب من محل واحد') : t('إلغاء طلب من {count} محلات', { count: row.branches.length })}</td>
            <td className="cell-wide"><span className="preview">{row.customerReason}</span>{row.otherMastersWaiting > 0 && <small className="warn-text">{t('{count} طلب لعملاء تانيين مستنيين القرار ده.', { count: row.otherMastersWaiting })}</small>}</td>
            <td data-label={t('قيمة المنتجات')}><bdi>{money(row.productsTotalPiasters)}</bdi><small>{t('رسوم التوصيل (منفصلة)')} <bdi>{money(row.deliveryFeePiasters)}</bdi></small></td>
            <td><Badge tone={row.status === 'REQUESTED' ? 'danger' : row.status === 'RESOLVED' ? 'success' : 'warning'}>{t(requestStates[row.status] ?? row.status)}</Badge></td>
            <td className="cell-actions">{row.canProcess && !open ? <button className="primary" aria-expanded={false} aria-label={t('{action}: طلب {code}', { action: t('خد قرار'), code })} onClick={() => toggle(row.id)}>{t('خد قرار')}</button> : <RowOpen open={open} label={t('{action}: طلب {code}', { action: row.canProcess ? t('خد قرار') : t('التفاصيل'), code })} onClick={() => toggle(row.id)} />}</td></tr>
            {open && <tr className="row-detail"><td colSpan={6}><CancellationCard row={row} busy={desk.busy} locked={desk.uncertain} onProcess={(note, goodsWithRider) => desk.send(`admin/recovery/cancellations/${row.id}/process`, { expectedOrderVersion: row.orderVersion, note, confirm: true, ...(Object.keys(goodsWithRider).length ? { goodsWithRider } : {}) }, t('الإلغاء اتنفذ. تابع البضاعة الراجعة من قسم المرتجعات.'), reload)} onRecheck={() => desk.send(`admin/recovery/cancellations/${row.id}/recheck-route`, {}, t('المسار اتفحص تاني.'), reload)} /></td></tr>}</Fragment>; })}</tbody></table>
        {page.nextBefore && <div className="table-foot"><button disabled={desk.busy} onClick={() => read(() => load(tab, view, page.nextBefore))}>{t('سجلات أقدم')}</button></div>}</div>}</>}
    <RegionScope session={session} expired={expired}>{regionId => tab === 'POLICY' ? <ReturnPolicy session={session} expired={expired} region={regionId} /> : <LiveReturns session={session} expired={expired} audience="STAFF" regionId={regionId} round={round} />}</RegionScope></>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('الإلغاءات والمرتجعات')} roles={['ADMIN', 'SUPER_ADMIN', 'SUPPORT']}>{(session, expired) => <Recovery session={session} expired={expired} />}</SessionGate>; }
