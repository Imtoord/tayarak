'use client';
import { msg } from '../../../l10n/text.mjs';
import { useI18n } from '../../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import RecoveryStatus from '../../recovery-status';
import SessionGate from '../../session-gate';
import { adjustmentCommand, answerCommand, closeCommand, cycleLabels, type DuePage, type DueRider, noTransfer, ordersText, parseDetail, parseDue, parseSettlementPage, pounds, type Settlement, type SettlementDetail, vehicleLabels } from '../../settlements.mjs';
import { Badge, Empty, Icon, PageHead, Segments, Skeleton } from '../../ui';
import { useRecovery } from '../../use-recovery';
import { ApiError, type WebSession } from '../../web-session.mjs';
import PeriodReport from './report';
import Statement, { SettlementHead, SettlementMoney } from './statement';
import { Select } from '../../select';

type Tab = 'DUE' | 'OPEN' | 'ALL' | 'REPORT';
type Page = { items: Settlement[]; nextBefore: string | null };

const accountCycles: Record<string, string> = { WEEKLY: msg('حساب أسبوعي'), MONTHLY: msg('حساب شهري') };
function DueCard({ row, busy, locked, canClose, onClose }: { row: DueRider; busy: boolean; locked: boolean; canClose: boolean; onClose: (note: string) => void }) {
  const { t, date } = useI18n(), when = (iso: string | undefined, label: string) => iso ? date(iso, 'shortDateTime') : label;
  const [open, setOpen] = useState(false), [confirmed, setConfirmed] = useState(false);
  return <article className="case-card"><header><div><h3>{row.riderName}</h3><p>{t(vehicleLabels[row.vehicleType])} • {t(accountCycles[row.cycle] ?? cycleLabels[row.cycle])}</p><p className="period">{t('من')} {when(row.periodStart, row.periodStartCairo)}<br />{t('لحد')} {when(row.periodEnd, row.periodEndCairo)}</p></div><Badge tone={row.periodEnded ? 'warning' : 'neutral'}>{row.periodEnded ? t('جاهز للإقفال') : t('الفترة لسه شغالة')}</Badge></header>
    <dl className="finance-balances"><div><dt>{t('رسوم توصيل {orders}', { orders: ordersText(row.deliveries) })}</dt><dd>{t(pounds(row.deliveryFeePiasters))}</dd></div><div><dt>{t('نصيب المندوب')}</dt><dd>{t(pounds(row.riderEarningsPiasters))}</dd></div><div className="grand"><dt>{t('عمولة طيارك')}</dt><dd>{t(pounds(row.commissionPiasters))}</dd></div></dl>
    {canClose && row.deliveries > 0 && <div className="case-actions"><button type="button" className={row.periodEnded ? 'primary' : ''} aria-expanded={open} disabled={busy || locked} onClick={() => { setOpen(!open); setConfirmed(false); }}>{row.periodEnded ? t('إقفال الكشف') : t('إقفال بدري')}</button>
      {open && <form onSubmit={event => { event.preventDefault(); if (confirmed) onClose(String(new FormData(event.currentTarget).get('note')).trim()); }}>
        <p>{row.periodEnded ? t('الكشف هيثبت على التوصيلات والعمولة اللي فوق.') : t('الكشف هيقف عند دلوقتي، وأي توصيل جديد هيدخل الكشف اللي بعده.')} {t('الأرقام مش بتتعدل بعد الإقفال، والتصحيح بيبقى بتعديل منفصل.')}</p>
        <label>{row.periodEnded ? t('ملاحظة (اختياري)') : t('سبب الإقفال البدري')}<textarea name="note" required={!row.periodEnded} maxLength={500} rows={2} /></label>
        <label className="check"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />{t('راجعت {orders} بعمولة {amount}.', { orders: ordersText(row.deliveries), amount: pounds(row.commissionPiasters) })}</label>
        <button className="primary" disabled={busy || locked || !confirmed}>{t('تأكيد الإقفال')}</button></form>}</div>}</article>;
}

function Settlements({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, date } = useI18n();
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
  return <><PageHead title={t('عمولة طيارك عند كل مندوب')} actions={region && tab !== 'REPORT' && <button disabled={desk.busy} onClick={() => read(() => row ? openOne(row.id) : load(region, tab))}><Icon name="refresh" /><span className="label">{t('تحديث')}</span></button>}>{t('الكشف بيتحسب من الطلبات اللي اتسلمت بس. السداد بيتسجل هنا بعد ما يحصل بره، والبوابة مش بتحول فلوس.')}</PageHead>
    {regions && regions.length !== 1 && <div className="portal-controls"><label>{t('المنطقة')}<Select value={region} disabled={desk.busy || desk.uncertain} onChange={event => { const id = event.target.value; setRegion(id); read(() => load(id, tab)); }}><option value="">{t('اختار المنطقة')}</option>{regions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</Select></label></div>}
    {region && !row && <div className="filter-row"><Segments<Tab> label={t('القسم')} value={tab} disabled={desk.busy || desk.uncertain} options={[{ value: 'DUE', label: t('حسابات جارية') }, { value: 'OPEN', label: t('كشوف محتاجة متابعة') }, { value: 'ALL', label: t('كل الكشوف') }, { value: 'REPORT', label: t('تقرير الفترة') }]} onChange={go} /></div>}
    <RecoveryStatus {...desk} />{invalid && <p role="alert" className="portal-error">{t(invalid)}</p>}
    {!region && regions && regions.length !== 1 && !desk.busy && <Empty title={regions.length ? t('اختار المنطقة الأول') : t('مفيش مناطق مربوطة بحسابك')} />}
    {tab === 'REPORT' && region && <PeriodReport key={region} session={session} expired={expired} region={region} />}
    {region && tab !== 'REPORT' && !row && desk.busy && !due && !page && <Skeleton />}
    {tab === 'DUE' && due && !row && <>{!due.items.length && <Empty title={t('مفيش توصيلات مستنية كشف')}>{t('أول ما طلب يتسلم هيظهر حساب المندوب هنا.')}</Empty>}
      <div className="case-grid">{due.items.map(item => <DueCard key={`${item.riderId}:${item.deliveries}`} row={item} busy={desk.busy} locked={desk.uncertain} canClose={due.canClose} onClose={note => desk.send('finance/settlements', closeCommand(item, note), t('الكشف اتقفل. هتلاقيه في الكشوف اللي محتاجة متابعة.'), () => load(region, 'DUE'))} />)}</div>
      {due.truncated && <p className="info-note">{t('ظاهر أول 100 مندوب. اقفل كشوفهم وحدّث الصفحة علشان الباقي يظهر.')}</p>}</>}
    {(tab === 'OPEN' || tab === 'ALL') && page && !row && <>{!page.items.length && <Empty title={t('مفيش كشوف هنا')}>{tab === 'OPEN' ? t('كل الكشوف المقفولة متسوية.') : t('اقفل أول كشف من الحسابات الجارية.')}</Empty>}
      <div className="case-grid">{page.items.map(item => <article className="case-card" key={item.id}><SettlementHead row={item} /><p className="case-total"><span>{item.balancePiasters < 0 ? t('رصيد للمندوب') : t('باقي على المندوب')}</span><bdi>{t(pounds(Math.abs(item.balancePiasters)))}</bdi></p>
        {item.waitingPiasters > 0 && <p className="info-note">{t('المندوب قال إنه سدد {amount} ومستني التأكيد.', { amount: pounds(item.waitingPiasters) })}</p>}<button disabled={desk.busy || desk.uncertain} onClick={() => read(() => openOne(item.id))}>{t('فتح كشف {name}', { name: item.riderName })}</button></article>)}</div>
      {page.nextBefore && <button disabled={desk.busy} onClick={() => read(() => load(region, tab, page.nextBefore))}>{t('كشوف أقدم')}</button>}</>}
    {row && <><button className="back" disabled={desk.busy || desk.uncertain} onClick={() => { setInvalid(''); read(() => load(region, tab)); }}>{t('رجوع للكشوف')}</button>
      <div className="statement-layout"><article className="case-card"><SettlementHead row={row} /><SettlementMoney row={row} />{row.balancePiasters < 0 && <p className="info-note">{t('الرصيد ده بيتسجل بس. مفيش تحويل بيتعمل للمندوب من هنا.')}</p>}<p className="small-note">{t('بضاعة الطلبات دي قيمتها {amount}، وحسابها منفصل مع المحلات.', { amount: pounds(row.goodsPiasters) })}</p></article>
        <article className="case-card"><Statement key={row.version} row={row} busy={desk.busy} locked={desk.uncertain} onAnswer={({ event, action, note }) => step(answerCommand(row, event, action, note), t('الرد اتسجل في الكشف.'))} onAdjust={value => { setInvalid(''); try { step(adjustmentCommand(row, value), t('التعديل مستني موافقة حد تاني.')); } catch (error) { setInvalid(error instanceof ApiError ? error.message : t('راجع المبلغ.')); } }} /></article></div>
      <div className="table-scroll" role="region" aria-label={t('توصيلات الكشف')} tabIndex={0}><table><caption>{t('توصيلات الكشف')}</caption><thead><tr><th scope="col">{t('وقت التسليم')}</th><th scope="col">{t('محلات')}</th><th scope="col">{t('رسوم التوصيل')}</th><th scope="col">{t('نسبة العمولة')}</th><th scope="col">{t('العمولة')}</th><th scope="col">{t('نصيب المندوب')}</th></tr></thead>
        <tbody>{detail.lines.map(line => <tr key={line.deliveryId}><th scope="row">{line.deliveredAt ? date(line.deliveredAt, 'shortDateTime') : line.deliveredAtCairo}</th><td>{line.vendorCount}</td><td>{t(pounds(line.deliveryFeePiasters))}</td><td>{line.commissionBps / 100}%</td><td>{t(pounds(line.commissionPiasters))}</td><td>{t(pounds(line.riderEarningsPiasters))}</td></tr>)}</tbody></table></div>
      {detail.nextAfter && <button disabled={desk.busy} onClick={() => read(() => openOne(row.id, detail.nextAfter))}>{t('باقي التوصيلات')}</button>}</>}</>;
}
export default function Page() {
  const { t } = useI18n(); return <SessionGate title={t('تسويات المندوبين')} roles={['FINANCE', 'ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <Settlements session={session} expired={expired} />}</SessionGate>; }
