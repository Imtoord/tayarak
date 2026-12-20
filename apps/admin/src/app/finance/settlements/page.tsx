'use client';
import { msg } from '../../../l10n/text.mjs';
import { useI18n } from '../../../l10n/provider';
import { Fragment, useCallback, useEffect, useState } from 'react';
import RecoveryStatus from '../../recovery-status';
import SessionGate from '../../session-gate';
import { adjustmentCommand, answerCommand, answerForms, closeCommand, cycleLabels, type DuePage, type DueRider, noTransfer, ordersText, parseDetail, parseDue, parseSettlementPage, pounds, type Settlement, type SettlementDetail, settlementFigures, settlementStates, vehicleLabels, waitingPayment } from '../../settlements.mjs';
import { Badge, Empty, Icon, PageHead, Segments, Skeleton, TopBar } from '../../ui';
import { useRecovery } from '../../use-recovery';
import { ApiError, type WebSession } from '../../web-session.mjs';
import PeriodReport from './report';
import Statement, { AnswerForm, SettlementHead, SettlementMoney } from './statement';
import { Select } from '../../select';

type Tab = 'DUE' | 'WAITING' | 'CLOSED' | 'DISPUTES' | 'REPORT';
type Page = { items: Settlement[]; nextBefore: string | null };

const accountCycles: Record<string, string> = { WEEKLY: msg('حساب أسبوعي'), MONTHLY: msg('حساب شهري') };
const statementCycles: Record<string, string> = { WEEKLY: msg('كشف أسبوعي'), MONTHLY: msg('كشف شهري') };
/** Closing a running account: the same reviewed command as before, opened under the Rider's row. */
function CloseForm({ row, off, onClose }: { row: DueRider; off: boolean; onClose: (note: string) => void }) {
  const { t } = useI18n(), [confirmed, setConfirmed] = useState(false);
  return <form className="case-actions" onSubmit={event => { event.preventDefault(); if (confirmed) onClose(String(new FormData(event.currentTarget).get('note')).trim()); }}>
    <p>{row.periodEnded ? t('الكشف هيثبت على التوصيلات والعمولة اللي فوق.') : t('الكشف هيقف عند دلوقتي، وأي توصيل جديد هيدخل الكشف اللي بعده.')} {t('الأرقام مش بتتعدل بعد الإقفال، والتصحيح بيبقى بتعديل منفصل.')}</p>
    <label>{row.periodEnded ? t('ملاحظة (اختياري)') : t('سبب الإقفال البدري')}<textarea name="note" required={!row.periodEnded} maxLength={500} rows={2} /></label>
    <label className="check"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />{t('راجعت {orders} بعمولة {amount}.', { orders: ordersText(row.deliveries), amount: pounds(row.commissionPiasters) })}</label>
    <button className="primary" disabled={off || !confirmed}>{t('تأكيد الإقفال')}</button></form>;
}

function Settlements({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, date } = useI18n(), when = (iso: string | undefined, label: string) => iso ? date(iso, 'shortDateTime') : label;
  const desk = useRecovery(session, expired, noTransfer), { read } = desk, off = desk.busy || desk.uncertain;
  const [regions, setRegions] = useState<{ id: string; name: string }[] | null>(null), [region, setRegion] = useState(''), [tab, setTab] = useState<Tab>('DUE');
  const [due, setDue] = useState<DuePage | null>(null), [open, setOpen] = useState<Page | null>(null), [all, setAll] = useState<Page | null>(null), [detail, setDetail] = useState<SettlementDetail | null>(null), [invalid, setInvalid] = useState(''), [asking, setAsking] = useState('');
  const list = useCallback(async (id: string, view: 'OPEN' | 'ALL', before?: string | null) => {
    const result = parseSettlementPage(await session.request(`finance/settlements?regionId=${encodeURIComponent(id)}&view=${view}${before ? `&before=${encodeURIComponent(before)}` : ''}`));
    (view === 'OPEN' ? setOpen : setAll)(old => before && old ? { ...result, items: [...old.items, ...result.items] } : result);
  }, [session]);
  // The running accounts and the statements that need a step are both read at once: the tiles and the tabs count them.
  const load = useCallback(async (id: string, next: Tab) => {
    setDue(null); setOpen(null); setAll(null); setDetail(null); setAsking('');
    if (!id) return;
    setDue(parseDue(await session.request(`finance/settlements/due?regionId=${encodeURIComponent(id)}`)));
    await list(id, 'OPEN');
    if (next === 'CLOSED') await list(id, 'ALL');
  }, [session, list]);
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
  const go = (next: Tab) => { setTab(next); setInvalid(''); setAsking(''); if (next === 'CLOSED' && !all) read(() => list(region, 'ALL')); };
  const row = detail?.settlement, step = (body: Record<string, unknown>, done: string) => row && desk.send(`finance/settlements/${row.id}/events`, body, done, () => openOne(row.id));
  const figures = settlementFigures(due?.items, open?.items), waiting = open?.items.filter(item => item.waitingPiasters > 0) ?? [], disputes = open?.items.filter(item => item.state === 'DISPUTED') ?? [];
  const shown = tab === 'WAITING' ? waiting : tab === 'DISPUTES' ? disputes : tab === 'CLOSED' ? all?.items ?? [] : [], older = tab === 'CLOSED' ? all?.nextBefore : open?.nextBefore;
  const ask = (key: string) => setAsking(asking === key ? '' : key);
  const opener = (item: Settlement, main = false) => <button className={main ? 'primary' : undefined} disabled={off} aria-label={main ? undefined : t('فتح كشف {name}', { name: item.riderName })} onClick={() => read(() => openOne(item.id))}>{main ? t('فتح كشف {name}', { name: item.riderName }) : <Icon name="chevron" />}</button>;
  const rider = (name: string, vehicleType: string, cycle: string) => <td className="cell-wide"><span className="person"><span className="avatar" aria-hidden="true">{[...name.trim()][0] ?? ''}</span><span><strong>{name}</strong><small>{t(vehicleLabels[vehicleType])} • {t(cycle)}</small></span></span></td>;
  const period = (item: { periodStart?: string; periodEnd?: string; periodStartCairo: string; periodEndCairo: string }) => <td data-label={t('الفترة')} className="muted">{when(item.periodStart, item.periodStartCairo)} – {when(item.periodEnd, item.periodEndCairo)}</td>;
  return <><TopBar>{regions && regions.length > 1 && <label className="region-switch"><Icon name="map" /><span className="visually-hidden">{t('المنطقة')}</span><Select value={region} disabled={off} onChange={event => { const id = event.target.value; setRegion(id); read(() => load(id, tab)); }}><option value="">{t('اختار المنطقة')}</option>{regions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</Select></label>}
      {regions?.length === 1 && <span className="region-switch single"><Icon name="map" /><span className="visually-hidden">{t('المنطقة')}: </span>{regions[0].name}</span>}
      {region && tab !== 'REPORT' && <button className="icon-button" disabled={desk.busy} aria-label={t('تحديث')} onClick={() => read(() => row ? openOne(row.id) : load(region, tab))}><Icon name="refresh" /></button>}</TopBar>
    <PageHead title={t('عمولة طيارك عند كل مندوب')}>{t('الكشف بيتحسب من الطلبات اللي اتسلمت بس. السداد بيتسجل هنا بعد ما يحصل بره، والبوابة مش بتحول فلوس.')}</PageHead>
    <RecoveryStatus {...desk} />{invalid && <p role="alert" className="portal-error">{t(invalid)}</p>}
    {!region && regions && regions.length !== 1 && !desk.busy && <Empty title={regions.length ? t('اختار المنطقة الأول') : t('مفيش مناطق مربوطة بحسابك')} />}
    {region && !row && due && open && <section className="kpis" aria-label={t('أرقام التسويات')}>
      <article className="kpi"><span>{t('عمولة الحسابات الجارية')}</span><strong><bdi>{t(pounds(figures.runningCommissionPiasters ?? 0))}</bdi></strong></article>
      <article className="kpi" data-hot={(figures.waitingPiasters ?? 0) > 0 || undefined}><span>{t('قالوا سددوا ومستنيين تأكيد')}</span><strong><bdi>{t(pounds(figures.waitingPiasters ?? 0))}</bdi></strong></article>
      <article className="kpi"><span>{t('باقي على المندوبين في الكشوف المقفولة')}</span><strong><bdi>{t(pounds(figures.owedPiasters ?? 0))}</bdi></strong></article>
      <article className="kpi"><span>{t('اعتراضات مفتوحة')}</span><strong>{figures.disputes ?? 0}</strong></article></section>}
    {region && !row && due && open && (due.truncated || open.nextBefore) && <p className="small-note">{t('الأرقام اللي فوق من الصفوف الظاهرة بس، وفي صفوف أقدم لسه ماتحملتش.')}</p>}
    {region && !row && <div className="filter-row"><Segments<Tab> label={t('القسم')} value={tab} disabled={off} options={[{ value: 'DUE', label: t('الحساب الجاري') }, { value: 'WAITING', label: waiting.length ? t('مستنية تأكيدك ({count})', { count: waiting.length }) : t('مستنية تأكيدك') }, { value: 'CLOSED', label: t('الكشوف المقفولة') }, { value: 'DISPUTES', label: disputes.length ? t('اعتراضات ({count})', { count: disputes.length }) : t('اعتراضات') }, { value: 'REPORT', label: t('تقرير الفترة') }]} onChange={go} /></div>}
    {tab === 'REPORT' && region && <PeriodReport key={region} session={session} expired={expired} region={region} />}
    {region && tab !== 'REPORT' && !row && desk.busy && (!due || !open || (tab === 'CLOSED' && !all)) && <Skeleton />}
    {tab === 'DUE' && due && !row && <>{!due.items.length && <Empty title={t('مفيش توصيلات مستنية كشف')}>{t('أول ما طلب يتسلم هيظهر حساب المندوب هنا.')}</Empty>}
      {due.items.length > 0 && <div className="table-card"><table className="data-table stack"><caption className="visually-hidden">{t('الحساب الجاري لكل مندوب')}</caption><thead><tr><th scope="col">{t('المندوب')}</th><th scope="col">{t('الفترة')}</th><th scope="col">{t('توصيلات')}</th><th scope="col">{t('رسوم التوصيل')}</th><th scope="col">{t('نصيب المندوب')}</th><th scope="col">{t('عمولة طيارك')}</th><th scope="col">{t('الحالة')}</th><th scope="col"><span className="visually-hidden">{t('إقفال')}</span></th></tr></thead>
        <tbody>{due.items.map(item => { const key = `close:${item.riderId}`, asked = asking === key; return <Fragment key={`${item.riderId}:${item.deliveries}`}><tr data-current={asked || undefined}>
          {rider(item.riderName, item.vehicleType, accountCycles[item.cycle] ?? cycleLabels[item.cycle])}{period(item)}
          <td data-label={t('توصيلات')}>{item.deliveries}</td><td data-label={t('رسوم التوصيل')}><bdi>{t(pounds(item.deliveryFeePiasters))}</bdi></td><td data-label={t('نصيب المندوب')}><bdi>{t(pounds(item.riderEarningsPiasters))}</bdi></td><td data-label={t('عمولة طيارك')}><strong><bdi>{t(pounds(item.commissionPiasters))}</bdi></strong></td>
          <td><Badge tone={item.periodEnded ? 'warning' : 'neutral'}>{item.periodEnded ? t('جاهز للإقفال') : t('الفترة لسه شغالة')}</Badge></td>
          <td className="cell-actions">{due.canClose && item.deliveries > 0 && <button type="button" className={item.periodEnded ? 'primary' : undefined} aria-expanded={asked} disabled={off} aria-label={t('{action}: {name}', { action: item.periodEnded ? t('إقفال الكشف') : t('إقفال بدري'), name: item.riderName })} onClick={() => ask(key)}>{item.periodEnded ? t('إقفال الكشف') : t('إقفال بدري')}</button>}</td></tr>
          {asked && <tr className="row-detail"><td colSpan={8}><CloseForm row={item} off={off} onClose={note => desk.send('finance/settlements', closeCommand(item, note), t('الكشف اتقفل. هتلاقيه في الكشوف المقفولة.'), () => load(region, 'DUE'))} /></td></tr>}</Fragment>; })}</tbody></table></div>}
      {due.truncated && <p className="info-note">{t('ظاهر أول 100 مندوب. اقفل كشوفهم وحدّث الصفحة علشان الباقي يظهر.')}</p>}</>}
    {(tab === 'WAITING' || tab === 'DISPUTES' || tab === 'CLOSED') && (tab === 'CLOSED' ? all : open) && !row && <>{!shown.length && <Empty title={tab === 'WAITING' ? t('مفيش سداد مستني تأكيدك') : tab === 'DISPUTES' ? t('مفيش اعتراضات مفتوحة') : t('مفيش كشوف هنا')}>{tab === 'WAITING' ? t('لما مندوب يقول إنه سدد هيظهر هنا علشان تأكد أو ترفض.') : tab === 'CLOSED' ? t('اقفل أول كشف من الحساب الجاري.') : undefined}</Empty>}
      {shown.length > 0 && <div className="table-card"><table className="data-table stack"><caption className="visually-hidden">{tab === 'WAITING' ? t('سداد مستني تأكيدك') : tab === 'DISPUTES' ? t('كشوف عليها اعتراض') : t('الكشوف المقفولة')}</caption>
        <thead><tr><th scope="col">{t('المندوب')}</th>{tab !== 'WAITING' && <th scope="col">{t('الفترة')}</th>}<th scope="col">{t('رسوم التوصيل')}</th><th scope="col">{t('عمولة طيارك')}</th>{tab === 'WAITING' ? <th scope="col">{t('قال إنه سدد')}</th> : <th scope="col">{t('سداد اتأكد')}</th>}<th scope="col">{t('الباقي')}</th>{tab !== 'WAITING' && <th scope="col">{t('الحالة')}</th>}<th scope="col"><span className="visually-hidden">{t('الخطوة')}</span></th></tr></thead>
        <tbody>{shown.map(item => { const payment = tab === 'WAITING' ? waitingPayment(item) : null, [asked, action] = asking.startsWith(`${item.id}:`) ? [true, asking.slice(item.id.length + 1)] : [false, ''], state = settlementStates[item.state];
          return <Fragment key={`${item.id}:${item.version}`}><tr data-current={asked || undefined}>
            {rider(item.riderName, item.vehicleType, statementCycles[item.cycle] ?? cycleLabels[item.cycle])}{tab !== 'WAITING' && period(item)}
            <td data-label={t('رسوم التوصيل')}><bdi>{t(pounds(item.deliveryFeePiasters))}</bdi></td><td data-label={t('عمولة طيارك')}><bdi>{t(pounds(item.commissionPiasters))}</bdi></td>
            {tab === 'WAITING' ? <td data-label={t('قال إنه سدد')}><strong><bdi>{t(pounds(item.waitingPiasters))}</bdi></strong>{payment && <small>{payment.occurredAt ? date(payment.occurredAt, 'shortDateTime') : payment.occurredAtCairo}</small>}</td> : <td data-label={t('سداد اتأكد')}><bdi>{t(pounds(item.paidPiasters))}</bdi></td>}
            <td data-label={item.balancePiasters < 0 ? t('رصيد للمندوب') : t('الباقي')}><bdi>{t(pounds(Math.abs(item.balancePiasters)))}</bdi>{item.balancePiasters < 0 && <small>{t('رصيد للمندوب')}</small>}</td>
            {tab !== 'WAITING' && <td><Badge tone={state.tone}>{t(state.label)}</Badge></td>}
            <td className="cell-actions">{payment && payment.amountPiasters !== null && <><button className="primary" disabled={off} aria-expanded={asked && action === 'PAYMENT_CONFIRMED'} aria-label={t('استلمت {amount} من {name}', { amount: pounds(payment.amountPiasters), name: item.riderName })} onClick={() => ask(`${item.id}:PAYMENT_CONFIRMED`)}>{t('استلمت {amount}', { amount: pounds(payment.amountPiasters) })}</button>
              {payment.actions.includes('PAYMENT_REJECTED') && <button disabled={off} aria-expanded={asked && action === 'PAYMENT_REJECTED'} aria-label={t('مستلمتش من {name}', { name: item.riderName })} onClick={() => ask(`${item.id}:PAYMENT_REJECTED`)}>{t('مستلمتش')}</button>}</>}
              {opener(item, tab === 'DISPUTES')}</td></tr>
            {asked && payment && answerForms[action] && <tr className="row-detail"><td colSpan={6}><h3>{t(answerForms[action].label)} • {item.riderName} • <bdi>{t(pounds(payment.amountPiasters ?? 0))}</bdi></h3><AnswerForm key={asking} action={action} off={off} onSubmit={note => desk.send(`finance/settlements/${item.id}/events`, answerCommand(item, payment, action, note), t('الرد اتسجل في الكشف.'), () => load(region, tab))} /></td></tr>}</Fragment>; })}</tbody></table>
        {older && <div className="table-foot"><button disabled={desk.busy} onClick={() => read(() => list(region, tab === 'CLOSED' ? 'ALL' : 'OPEN', older))}>{t('كشوف أقدم')}</button></div>}</div>}
      {!shown.length && older && <button disabled={desk.busy} onClick={() => read(() => list(region, tab === 'CLOSED' ? 'ALL' : 'OPEN', older))}>{t('كشوف أقدم')}</button>}</>}
    {region && !row && tab !== 'REPORT' && <p className="small-note note-line"><Icon name="shield" />{t('التأكيد بيسجّل إنك استلمت الفلوس من المندوب بره البوابة. مفيش أي تحويل بيتعمل من هنا.')}</p>}
    {row && <><button className="back" disabled={off} onClick={() => { setInvalid(''); read(() => load(region, tab)); }}>{t('رجوع للكشوف')}</button>
      <div className="statement-layout"><article className="case-card"><SettlementHead row={row} /><SettlementMoney row={row} />{row.balancePiasters < 0 && <p className="info-note">{t('الرصيد ده بيتسجل بس. مفيش تحويل بيتعمل للمندوب من هنا.')}</p>}<p className="small-note">{t('بضاعة الطلبات دي قيمتها {amount}، وحسابها منفصل مع المحلات.', { amount: pounds(row.goodsPiasters) })}</p></article>
        <article className="case-card"><Statement key={row.version} row={row} busy={desk.busy} locked={desk.uncertain} onAnswer={({ event, action, note }) => step(answerCommand(row, event, action, note), t('الرد اتسجل في الكشف.'))} onAdjust={value => { setInvalid(''); try { step(adjustmentCommand(row, value), t('التعديل مستني موافقة حد تاني.')); } catch (error) { setInvalid(error instanceof ApiError ? error.message : t('راجع المبلغ.')); } }} /></article></div>
      <div className="table-scroll" role="region" aria-label={t('توصيلات الكشف')} tabIndex={0}><table><caption>{t('توصيلات الكشف')}</caption><thead><tr><th scope="col">{t('وقت التسليم')}</th><th scope="col">{t('محلات')}</th><th scope="col">{t('رسوم التوصيل')}</th><th scope="col">{t('نسبة العمولة')}</th><th scope="col">{t('العمولة')}</th><th scope="col">{t('نصيب المندوب')}</th></tr></thead>
        <tbody>{detail.lines.map(line => <tr key={line.deliveryId}><th scope="row">{line.deliveredAt ? date(line.deliveredAt, 'shortDateTime') : line.deliveredAtCairo}</th><td>{line.vendorCount}</td><td>{t(pounds(line.deliveryFeePiasters))}</td><td>{line.commissionBps / 100}%</td><td>{t(pounds(line.commissionPiasters))}</td><td>{t(pounds(line.riderEarningsPiasters))}</td></tr>)}</tbody></table></div>
      {detail.nextAfter && <button disabled={desk.busy} onClick={() => read(() => openOne(row.id, detail.nextAfter))}>{t('باقي التوصيلات')}</button>}</>}</>;
}
export default function Page() {
  const { t } = useI18n(); return <SessionGate title={t('تسويات المندوبين')} roles={['FINANCE', 'ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <Settlements session={session} expired={expired} />}</SessionGate>; }
