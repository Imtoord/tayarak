'use client';
import { useCallback, useEffect, useState } from 'react';
import RecoveryStatus from '../recovery-status';
import { type Cancellation, cancellationPlan, parseCancellation, parsePage, type RecoveryPage, type ReturnCase } from '../recovery.mjs';
import ReturnCaseCard from '../return-case';
import SessionGate from '../session-gate';
import LiveReturns from '../live-returns';
import RegionScope from '../region-scope';
import { Badge, Empty, Icon, PageHead, Segments, Skeleton } from '../ui';
import { readCases, useRecovery } from '../use-recovery';
import { egp, type WebSession } from '../web-session.mjs';
import ReturnPolicy from './return-policy';

type Tab = 'CANCELLATIONS' | 'CASES' | 'POLICY';
type View = 'OPEN' | 'CLOSED';
const branchStates: Record<string, string> = { PENDING: 'طلب جديد', ACCEPTED: 'مقبول', PREPARING: 'بيتجهز', READY: 'جاهز', PICKED_UP: 'مع المندوب', DELIVERED: 'اتسلم للعميل', RETURN_REQUESTED: 'راجع للفرع', RETURNED: 'رجع', CANCELLED: 'اتلغى', DISPUTED: 'نزاع' };
const requestStates: Record<string, string> = { REQUESTED: 'جديد • محتاج قرار', PROCESSING: 'مستني رجوع البضاعة', DISPUTED: 'نزاع', RESOLVED: 'اتقفل' };

function CancellationCard({ row, busy, locked, onProcess, onRecheck }: { row: Cancellation; busy: boolean; locked: boolean; onProcess: (note: string, goodsWithRider: Record<string, boolean>) => void; onRecheck: () => void }) {
  const [open, setOpen] = useState(false), [confirmed, setConfirmed] = useState(false), [holder, setHolder] = useState<Record<string, boolean>>({}), unclear = row.branches.filter(branch => branch.handoverUnclear), plan = cancellationPlan(row, holder);
  return <article className="case-card"><header><div><h3>إلغاء طلب من {row.branches.length === 1 ? 'محل واحد' : `${row.branches.length} محلات`}</h3><p>{row.requestedAtCairo}</p></div><Badge tone={row.status === 'REQUESTED' ? 'danger' : row.status === 'RESOLVED' ? 'success' : 'warning'}>{requestStates[row.status] ?? row.status}</Badge></header>
    <blockquote>{row.customerReason}</blockquote>
    {row.otherMastersWaiting > 0 && <p className="portal-error">مسار {row.riderName ?? 'المندوب'} متوقف، ومعاه {row.otherMastersWaiting} طلب لعملاء تانيين مستنيين القرار ده.</p>}
    <ul className="line-items">{row.branches.map(branch => <li key={branch.vendorOrderId}><span>{branch.label}</span><small>{branchStates[branch.status] ?? branch.status}</small><bdi>{egp(branch.itemTotalPiasters)}</bdi></li>)}</ul>
    <p className="case-total"><span>قيمة المنتجات</span><bdi>{egp(row.productsTotalPiasters)}</bdi></p><p className="case-total muted"><span>رسوم التوصيل (منفصلة)</span><bdi>{egp(row.deliveryFeePiasters)}</bdi></p>
    {row.routeStillFrozen && <div className="portal-error"><p>باقي المسار لسه متوقف لأن البضاعة الراجعة مع المندوب بتعدي حمولته. هيكمل أول ما يرجعها.</p><button disabled={busy || locked} onClick={onRecheck}>إعادة فحص المسار</button></div>}
    {row.canProcess && !open && <button className="primary" disabled={busy || locked} onClick={() => setOpen(true)}>مراجعة الإلغاء</button>}
    {row.canProcess && open && <form className="case-actions" onSubmit={event => { event.preventDefault(); onProcess(String(new FormData(event.currentTarget).get('note')).trim(), holder); }}>
      {unclear.map(branch => <fieldset key={branch.vendorOrderId}><legend>{branch.label}: الفرع سجّل إنه سلّم، والمندوب ماأكدش. اسأل الاتنين: البضاعة فين؟</legend><label className="check"><input type="radio" name={`holder:${branch.vendorOrderId}`} required onChange={() => setHolder({ ...holder, [branch.vendorOrderId]: true })} />مع المندوب</label><label className="check"><input type="radio" name={`holder:${branch.vendorOrderId}`} required onChange={() => setHolder({ ...holder, [branch.vendorOrderId]: false })} />لسه في الفرع</label></fieldset>)}
      <h4>اللي هيحصل بعد التأكيد</h4><ul className="effects">{plan.delivered ? <li>الطلب اتسلم بالفعل، فالتسليم هيفضل محفوظ وهيتفتح {plan.returns} سجل مرتجع للفروع.</li> : <><li>{plan.stopped ? `${plan.stopped} فرع لسه مسلّمش هيقف تجهيزه.` : 'مفيش فروع لسه بتجهز.'}</li><li>{plan.collected ? `${plan.collected} فرع بضاعته مع المندوب وهيتفتح له سجل مرتجع.` : 'مفيش بضاعة مع المندوب.'}</li><li>الطلب هيتشال من المسار، وطلبات العملاء التانيين هتفضل زي ما هي.</li></>}<li>مفيش استرداد أو تحويل بيتسجل من هنا.</li></ul>
      <label>ملاحظة القرار<textarea name="note" required maxLength={500} rows={3} placeholder="من غير أرقام أو بيانات شخصية" /></label>
      <label className="check"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />راجعت حالة كل فرع وموافق على الخطوات دي.</label>
      <div className="button-row"><button className="primary" disabled={busy || locked || !confirmed}>تأكيد الإلغاء</button><button type="button" disabled={busy} onClick={() => setOpen(false)}>رجوع</button></div></form>}
  </article>;
}

function Recovery({ session, expired }: { session: WebSession; expired: () => void }) {
  const desk = useRecovery(session, expired), { read } = desk;
  const [tab, setTab] = useState<Tab>('CANCELLATIONS'), [view, setView] = useState<View>('OPEN');
  const [requests, setRequests] = useState<RecoveryPage<Cancellation> | null>(null), [cases, setCases] = useState<RecoveryPage<ReturnCase> | null>(null);
  const load = useCallback(async (nextTab: Tab, nextView: View, before?: string | null) => {
    if (nextTab === 'POLICY') return;
    if (!before) { setRequests(null); setCases(null); }
    if (nextTab === 'CASES') { const page = await readCases(session, 'admin/recovery/cases', nextView, before); setCases(old => before && old ? { ...page, items: [...old.items, ...page.items] } : page); }
    else { const page = parsePage(await session.request(`admin/recovery/cancellations?view=${nextView}${before ? `&before=${encodeURIComponent(before)}` : ''}`), parseCancellation); setRequests(old => before && old ? { ...page, items: [...old.items, ...page.items] } : page); }
  }, [session]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(() => load('CANCELLATIONS', 'OPEN')); }, [load]);
  const go = (nextTab: Tab, nextView: View) => { setTab(nextTab); setView(nextView); read(() => load(nextTab, nextView)); };
  const reload = () => load(tab, view), page = tab === 'CASES' ? cases : requests;
  return <><PageHead title="من الإلغاء لحد ما البضاعة ترجع" actions={tab !== 'POLICY' && <button disabled={desk.busy} onClick={() => read(reload)}><Icon name="refresh" />تحديث</button>}>كل إلغاء بيوقف المسار لحد ما يتراجع. هنا بتفك المسار لباقي العملاء وتتابع البضاعة الراجعة.</PageHead>
    <div className="filter-row"><Segments<Tab> label="القسم" value={tab} disabled={desk.busy} options={[{ value: 'CANCELLATIONS', label: 'طلبات الإلغاء' }, { value: 'CASES', label: 'المرتجعات والنزاعات' }, ...(session.actor?.role === 'SUPPORT' ? [] : [{ value: 'POLICY' as const, label: 'سياسة الإرجاع' }])]} onChange={next => go(next, 'OPEN')} />
      {tab !== 'POLICY' && <Segments<View> label="الحالة" value={view} disabled={desk.busy} options={[{ value: 'OPEN', label: 'مفتوحة' }, { value: 'CLOSED', label: 'مقفولة' }]} onChange={next => go(tab, next)} />}</div>
    {session.actor?.role === 'SUPPORT' && <p className="info-note">حساب خدمة العملاء بيشوف السجل بس. القرار للإدارة.</p>}
    <RecoveryStatus {...desk} />
    {tab === 'POLICY' ? <ReturnPolicy session={session} expired={expired} /> : <>
      {!page && desk.busy && <Skeleton />}
      {page && !page.items.length && <Empty title={tab === 'CASES' ? 'مفيش مرتجعات هنا' : 'مفيش طلبات إلغاء هنا'}>{view === 'OPEN' ? 'كل حاجة متقفلة في مناطقك.' : undefined}</Empty>}
      <div className="case-grid">{tab === 'CASES'
        ? cases?.items.map(row => <ReturnCaseCard key={`${row.id}:${row.version}`} row={row} busy={desk.busy} locked={desk.uncertain} onStep={(item, step) => desk.send(`admin/recovery/cases/${item.id}/events`, { expectedVersion: item.version, ...step, confirm: true }, 'القرار اتسجل.', reload)} />)
        : requests?.items.map(row => <CancellationCard key={`${row.id}:${row.orderVersion}`} row={row} busy={desk.busy} locked={desk.uncertain} onProcess={(note, goodsWithRider) => desk.send(`admin/recovery/cancellations/${row.id}/process`, { expectedOrderVersion: row.orderVersion, note, confirm: true, ...(Object.keys(goodsWithRider).length ? { goodsWithRider } : {}) }, 'الإلغاء اتنفذ. تابع البضاعة الراجعة من قسم المرتجعات.', reload)} onRecheck={() => desk.send(`admin/recovery/cancellations/${row.id}/recheck-route`, {}, 'المسار اتفحص تاني.', reload)} />)}</div>
      {page?.nextBefore && <button disabled={desk.busy} onClick={() => read(() => load(tab, view, page.nextBefore))}>سجلات أقدم</button>}</>}
    <RegionScope session={session} expired={expired}>{regionId => <LiveReturns session={session} expired={expired} audience="STAFF" regionId={regionId} />}</RegionScope></>;
}
export default function Page() { return <SessionGate title="الإلغاءات والمرتجعات" roles={['ADMIN', 'SUPER_ADMIN', 'SUPPORT']}>{(session, expired) => <Recovery session={session} expired={expired} />}</SessionGate>; }
