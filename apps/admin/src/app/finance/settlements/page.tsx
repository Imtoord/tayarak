'use client';
import { useCallback, useEffect, useState } from 'react';
import RecoveryStatus from '../../recovery-status';
import SessionGate from '../../session-gate';
import { adjustmentCommand, answerCommand, closeCommand, cycleLabels, type DuePage, type DueRider, noTransfer, ordersText, parseDetail, parseDue, parseSettlementPage, pounds, type Settlement, type SettlementDetail, vehicleLabels } from '../../settlements.mjs';
import { Badge, Empty, Icon, PageHead, Segments, Skeleton } from '../../ui';
import { useRecovery } from '../../use-recovery';
import { ApiError, type WebSession } from '../../web-session.mjs';
import PeriodReport from './report';
import Statement, { SettlementHead, SettlementMoney } from './statement';

type Tab = 'DUE' | 'OPEN' | 'ALL' | 'REPORT';
type Page = { items: Settlement[]; nextBefore: string | null };

function DueCard({ row, busy, locked, canClose, onClose }: { row: DueRider; busy: boolean; locked: boolean; canClose: boolean; onClose: (note: string) => void }) {
  const [open, setOpen] = useState(false), [confirmed, setConfirmed] = useState(false);
  return <article className="case-card"><header><div><h3>{row.riderName}</h3><p>{vehicleLabels[row.vehicleType]} • حساب {cycleLabels[row.cycle]}</p><p className="period">من {row.periodStartCairo}<br />لحد {row.periodEndCairo}</p></div><Badge tone={row.periodEnded ? 'warning' : 'neutral'}>{row.periodEnded ? 'جاهز للإقفال' : 'الفترة لسه شغالة'}</Badge></header>
    <dl className="finance-balances"><div><dt>رسوم توصيل {ordersText(row.deliveries)}</dt><dd>{pounds(row.deliveryFeePiasters)}</dd></div><div><dt>نصيب المندوب</dt><dd>{pounds(row.riderEarningsPiasters)}</dd></div><div className="grand"><dt>عمولة طيارك</dt><dd>{pounds(row.commissionPiasters)}</dd></div></dl>
    {canClose && row.deliveries > 0 && <div className="case-actions"><button type="button" className={row.periodEnded ? 'primary' : ''} aria-expanded={open} disabled={busy || locked} onClick={() => { setOpen(!open); setConfirmed(false); }}>{row.periodEnded ? 'إقفال الكشف' : 'إقفال بدري'}</button>
      {open && <form onSubmit={event => { event.preventDefault(); if (confirmed) onClose(String(new FormData(event.currentTarget).get('note')).trim()); }}>
        <p>{row.periodEnded ? 'الكشف هيثبت على التوصيلات والعمولة اللي فوق.' : 'الكشف هيقف عند دلوقتي، وأي توصيل جديد هيدخل الكشف اللي بعده.'} الأرقام مش بتتعدل بعد الإقفال، والتصحيح بيبقى بتعديل منفصل.</p>
        <label>{row.periodEnded ? 'ملاحظة (اختياري)' : 'سبب الإقفال البدري'}<textarea name="note" required={!row.periodEnded} maxLength={500} rows={2} /></label>
        <label className="check"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />راجعت {ordersText(row.deliveries)} بعمولة {pounds(row.commissionPiasters)}.</label>
        <button className="primary" disabled={busy || locked || !confirmed}>تأكيد الإقفال</button></form>}</div>}</article>;
}

function Settlements({ session, expired }: { session: WebSession; expired: () => void }) {
  const desk = useRecovery(session, expired, noTransfer), { read } = desk;
  const [regions, setRegions] = useState<{ id: string; name: string }[] | null>(null), [region, setRegion] = useState(''), [tab, setTab] = useState<Tab>('DUE');
  const [due, setDue] = useState<DuePage | null>(null), [page, setPage] = useState<Page | null>(null), [detail, setDetail] = useState<SettlementDetail | null>(null), [invalid, setInvalid] = useState('');
  const load = useCallback(async (id: string, next: Tab, before?: string | null) => {
    if (!before) { setDue(null); setPage(null); setDetail(null); }
    if (!id || next === 'REPORT') return;
    const query = `regionId=${encodeURIComponent(id)}`;
    if (next === 'DUE') { setDue(parseDue(await session.request(`finance/settlements/due?${query}`))); return; }
    const result = parseSettlementPage(await session.request(`finance/settlements?${query}&view=${next}${before ? `&before=${encodeURIComponent(before)}` : ''}`));
    setPage(old => before && old ? { ...result, items: [...old.items, ...result.items] } : result);
  }, [session]);
  const openOne = useCallback(async (id: string, after?: string | null) => {
    if (!after) setDetail(null);
    const result = parseDetail(await session.request(`finance/settlements/${encodeURIComponent(id)}${after ? `?after=${encodeURIComponent(after)}` : ''}`));
    setDetail(old => after && old?.settlement.id === id ? { ...result, lines: [...old.lines, ...result.lines] } : result);
  }, [session]);
  useEffect(() => { read(async () => {
    const rows = await session.request<{ id: string; name: string }[]>('regions'); setRegions(rows);
    if (rows.length === 1) { setRegion(rows[0].id); await load(rows[0].id, 'DUE'); }
  });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);
  const go = (next: Tab) => { setTab(next); setInvalid(''); read(() => load(region, next)); };
  const row = detail?.settlement, step = (body: Record<string, unknown>, done: string) => row && desk.send(`finance/settlements/${row.id}/events`, body, done, () => openOne(row.id));
  return <><PageHead title="عمولة طيارك عند كل مندوب" actions={region && tab !== 'REPORT' && <button disabled={desk.busy} onClick={() => read(() => row ? openOne(row.id) : load(region, tab))}><Icon name="refresh" />تحديث</button>}>الكشف بيتحسب من الطلبات اللي اتسلمت بس. السداد بيتسجل هنا بعد ما يحصل بره، والبوابة مش بتحول فلوس.</PageHead>
    {regions && regions.length !== 1 && <div className="portal-controls"><label>المنطقة<select value={region} disabled={desk.busy || desk.uncertain} onChange={event => { const id = event.target.value; setRegion(id); read(() => load(id, tab)); }}><option value="">اختار المنطقة</option>{regions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div>}
    {region && !row && <div className="filter-row"><Segments<Tab> label="القسم" value={tab} disabled={desk.busy || desk.uncertain} options={[{ value: 'DUE', label: 'حسابات جارية' }, { value: 'OPEN', label: 'كشوف محتاجة متابعة' }, { value: 'ALL', label: 'كل الكشوف' }, { value: 'REPORT', label: 'تقرير الفترة' }]} onChange={go} /></div>}
    <RecoveryStatus {...desk} />{invalid && <p role="alert" className="portal-error">{invalid}</p>}
    {!region && regions && regions.length !== 1 && !desk.busy && <Empty title={regions.length ? 'اختار المنطقة الأول' : 'مفيش مناطق مربوطة بحسابك'} />}
    {tab === 'REPORT' && region && <PeriodReport key={region} session={session} expired={expired} region={region} />}
    {region && tab !== 'REPORT' && !row && desk.busy && !due && !page && <Skeleton />}
    {tab === 'DUE' && due && !row && <>{!due.items.length && <Empty title="مفيش توصيلات مستنية كشف">أول ما طلب يتسلم هيظهر حساب المندوب هنا.</Empty>}
      <div className="case-grid">{due.items.map(item => <DueCard key={`${item.riderId}:${item.deliveries}`} row={item} busy={desk.busy} locked={desk.uncertain} canClose={due.canClose} onClose={note => desk.send('finance/settlements', closeCommand(item, note), 'الكشف اتقفل. هتلاقيه في الكشوف اللي محتاجة متابعة.', () => load(region, 'DUE'))} />)}</div>
      {due.truncated && <p className="info-note">ظاهر أول 100 مندوب. اقفل كشوفهم وحدّث الصفحة علشان الباقي يظهر.</p>}</>}
    {(tab === 'OPEN' || tab === 'ALL') && page && !row && <>{!page.items.length && <Empty title="مفيش كشوف هنا">{tab === 'OPEN' ? 'كل الكشوف المقفولة متسوية.' : 'اقفل أول كشف من الحسابات الجارية.'}</Empty>}
      <div className="case-grid">{page.items.map(item => <article className="case-card" key={item.id}><SettlementHead row={item} /><p className="case-total"><span>{item.balancePiasters < 0 ? 'رصيد للمندوب' : 'باقي على المندوب'}</span><bdi>{pounds(Math.abs(item.balancePiasters))}</bdi></p>
        {item.waitingPiasters > 0 && <p className="info-note">المندوب قال إنه سدد {pounds(item.waitingPiasters)} ومستني التأكيد.</p>}<button disabled={desk.busy || desk.uncertain} onClick={() => read(() => openOne(item.id))}>فتح كشف {item.riderName}</button></article>)}</div>
      {page.nextBefore && <button disabled={desk.busy} onClick={() => read(() => load(region, tab, page.nextBefore))}>كشوف أقدم</button>}</>}
    {row && <><button className="back" disabled={desk.busy || desk.uncertain} onClick={() => { setInvalid(''); read(() => load(region, tab)); }}>رجوع للكشوف</button>
      <div className="statement-layout"><article className="case-card"><SettlementHead row={row} /><SettlementMoney row={row} />{row.balancePiasters < 0 && <p className="info-note">الرصيد ده بيتسجل بس. مفيش تحويل بيتعمل للمندوب من هنا.</p>}<p className="small-note">بضاعة الطلبات دي قيمتها {pounds(row.goodsPiasters)}، وحسابها منفصل مع المحلات.</p></article>
        <article className="case-card"><Statement key={row.version} row={row} busy={desk.busy} locked={desk.uncertain} onAnswer={({ event, action, note }) => step(answerCommand(row, event, action, note), 'الرد اتسجل في الكشف.')} onAdjust={value => { setInvalid(''); try { step(adjustmentCommand(row, value), 'التعديل مستني موافقة حد تاني.'); } catch (error) { setInvalid(error instanceof ApiError ? error.message : 'راجع المبلغ.'); } }} /></article></div>
      <div className="table-scroll" role="region" aria-label="توصيلات الكشف" tabIndex={0}><table><caption>توصيلات الكشف</caption><thead><tr><th scope="col">وقت التسليم</th><th scope="col">محلات</th><th scope="col">رسوم التوصيل</th><th scope="col">نسبة العمولة</th><th scope="col">العمولة</th><th scope="col">نصيب المندوب</th></tr></thead>
        <tbody>{detail.lines.map(line => <tr key={line.deliveryId}><th scope="row">{line.deliveredAtCairo}</th><td>{line.vendorCount}</td><td>{pounds(line.deliveryFeePiasters)}</td><td>{line.commissionBps / 100}%</td><td>{pounds(line.commissionPiasters)}</td><td>{pounds(line.riderEarningsPiasters)}</td></tr>)}</tbody></table></div>
      {detail.nextAfter && <button disabled={desk.busy} onClick={() => read(() => openOne(row.id, detail.nextAfter))}>باقي التوصيلات</button>}</>}</>;
}
export default function Page() { return <SessionGate title="تسويات المندوبين" roles={['FINANCE', 'ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <Settlements session={session} expired={expired} />}</SessionGate>; }
