'use client';
import { msg } from '../../l10n/text.mjs';
import { useI18n, useT } from '../../l10n/provider';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { orderStates } from '../management.mjs';
import RecoveryStatus from '../recovery-status';
import { OrderPhotos } from '../private-photo';
import LiveCancel from './live-cancel';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { shopsText } from '../settlements.mjs';
import { askers, type Found, orderAnswer, type OrderFacts, parseFound, parseOrderFacts, parseTickets, shopStates, type Ticket, ticketState, topics } from '../support.mjs';
import SupportThread from '../support-thread';
import { Badge, Empty, Icon, PageHead, Segments, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import type { WebSession } from '../web-session.mjs';

type View = 'OPEN' | 'MINE' | 'WAITING' | 'RESOLVED';
const views: { value: View; label: string }[] = [{ value: 'OPEN', label: msg('مستنية ردنا') }, { value: 'MINE', label: msg('معايا') }, { value: 'WAITING', label: msg('مستنيين ردهم') }, { value: 'RESOLVED', label: msg('اتقفلت') }];
const nothing: Record<View, string> = { OPEN: msg('مفيش حد مستني رد'), MINE: msg('مفيش طلبات معاك'), WAITING: msg('مفيش طلبات هنا'), RESOLVED: msg('لسه مفيش طلبات اتقفلت') };

function Order({ session, expired, changed, facts, onClose, onTicket }: { session: WebSession; expired: () => void; changed: () => Promise<void>; facts: OrderFacts; onClose: () => void; onTicket: (id: string) => void }) {
  const { t, money, date } = useI18n();
  const state = orderStates[facts.status];
  return <article className="panel" aria-label={t('طلب {code}', { code: facts.code })}><header className="map-heading"><div><h3>{t('طلب {code}', { code: facts.code })}</h3><p>{facts.customerName} • {date(facts.createdAt)}</p></div><Badge tone={state.tone}>{t(state.label)}</Badge></header>
    <p className="info-note"><strong>{t(orderAnswer(facts))}</strong></p>
    <ul className="branch-list">{facts.shops.map(shop => <li key={shop.id}><div><strong>{shop.name}</strong><span>{shop.items.join(t('، '))}</span></div><Badge>{shopStates[shop.status] ? t(shopStates[shop.status]) : t('محتاج تحديث')}</Badge><bdi>{money(shop.itemTotalPiasters)}</bdi></li>)}</ul>
    <p className="case-total"><span>{t('المنتجات')}</span><bdi>{money(facts.productsTotalPiasters)}</bdi></p><p className="case-total"><span>{t('التوصيل')}</span><bdi>{money(facts.deliveryFeePiasters)}</bdi></p>
    {facts.deliveryBy && !facts.deliveredAt && <p>{t('المفروض يوصل قبل {at}', { at: date(facts.deliveryBy) })}</p>}{facts.deliveredAt && <p>{t('اتسلم {at}', { at: date(facts.deliveredAt) })}</p>}
    {facts.tickets.map(row => <button key={row.id} onClick={() => onTicket(row.id)}>{t('طلب مساعدة {code} • {topic}', { code: row.code, topic: topics[row.topic] })}</button>)}
    <OrderPhotos session={session} photos={facts.deliveryPhotos} title={t('صور التسليم من المندوب')} />
    <LiveCancel session={session} expired={expired} facts={facts} changed={changed} />
    <p className="small-note">{t('فتح بيانات الطلب بيتسجل باسمك. رقم العميل وعنوانه مش بيظهروا هنا.')}</p><div className="button-row"><button onClick={onClose}>{t('إخفاء')}</button></div></article>;
}
function Desk({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const { t, date } = useI18n();
  const desk = useRecovery(session, expired), { read } = desk;
  const [view, setView] = useState<View>('OPEN'), [rows, setRows] = useState<Ticket[] | null>(null), [before, setBefore] = useState<string | null>(null), [openCount, setOpenCount] = useState(0), [ticket, setTicket] = useState(''), [search, setSearch] = useState(''), [found, setFound] = useState<Found[] | null>(null), [facts, setFacts] = useState<OrderFacts | null>(null);
  const load = useCallback(async (next: View, from?: string | null) => {
    if (!from) setRows(null);
    const page = parseTickets(await session.request(`support/desk?regionId=${encodeURIComponent(region)}&view=${next}${from ? `&before=${encodeURIComponent(from)}` : ''}`));
    setRows(old => from && old ? [...old, ...page.items] : page.items); setBefore(page.nextBefore); setOpenCount(page.openCount);
  }, [session, region]);
  useEffect(() => { if (!ticket) read(() => load(view)); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [load, view, ticket]);
  const openOrder = (id: string) => read(async () => { setFacts(null); setFacts(parseOrderFacts(await session.request(`support/orders/${encodeURIComponent(id)}`))); });
  const find = (event: FormEvent) => { event.preventDefault(); read(async () => { setFacts(null); setFound(null); setFound(parseFound(await session.request(`support/orders?regionId=${encodeURIComponent(region)}&search=${encodeURIComponent(search.trim())}`))); }); };
  return <><PageHead title={t('طلبات المساعدة')} actions={!ticket && <button disabled={desk.busy} onClick={() => read(() => load(view))}><Icon name="refresh" /><span className="label">{t('تحديث')}</span></button>}>{t('اللي مستني من زمان بيظهر الأول. ردك بيوصل لصاحب الطلب باسم طيارك.')}</PageHead>
    <form className="filter-row" role="search" onSubmit={find}><label>{t('دوّر على طلب')}<input value={search} onChange={event => setSearch(event.target.value)} placeholder={t('رقم الطلب أو موبايل العميل كامل')} maxLength={40} required autoComplete="off" /></label><button disabled={desk.busy}>{t('بحث')}</button></form>
    <RecoveryStatus {...desk} />
    {found && !facts && (found.length ? <ul className="branch-list panel">{found.map(row => <li key={row.id}><div><strong>{t('طلب {code}', { code: row.code })}</strong><span>{row.customerName} • {t(shopsText(row.shopCount))} • {date(row.createdAt)}</span></div><Badge tone={orderStates[row.status].tone}>{t(orderStates[row.status].label)}</Badge><button onClick={() => openOrder(row.id)} aria-label={t('فتح طلب {code}', { code: row.code })}>{t('فتح')}</button></li>)}</ul> : <Empty title={t('مفيش طلب بالرقم ده في المنطقة')}>{t('اتأكد من الست حروف والأرقام، أو اكتب رقم الموبايل كامل.')}</Empty>)}
    {facts && <Order key={facts.id} session={session} expired={expired} changed={async () => setFacts(parseOrderFacts(await session.request(`support/orders/${encodeURIComponent(facts.id)}`)))} facts={facts} onClose={() => setFacts(null)} onTicket={id => { setFacts(null); setTicket(id); }} />}
    {ticket ? <SupportThread key={ticket} session={session} expired={expired} id={ticket} desk onBack={() => setTicket('')} onOrder={openOrder} /> : <>
      <div className="filter-row"><Segments<View> label={t('عرض طلبات المساعدة')} value={view} disabled={desk.busy} onChange={setView} options={views.map(row => row.value === 'OPEN' && openCount ? { ...row, label: `${t(row.label)} (${openCount})` } : row)} /></div>
      {!rows && desk.busy && <Skeleton />}{rows && !rows.length && <Empty title={t(nothing[view])} />}
      <div className="case-grid">{rows?.map(row => { const state = ticketState(row, true); return <article className="case-card" key={row.id}><header><div><h3>{t(topics[row.topic])}</h3><p>{row.openedBy} • {askers[row.openerRole!] ? t(askers[row.openerRole!]) : t('حساب')}{row.orderCode && <> • {t('طلب {code}', { code: row.orderCode })}</>}</p></div><Badge tone={state.tone}>{t(state.label)}</Badge></header><p className="preview">{row.preview}</p><p className="small-note">{date(row.lastMessageAt)}{row.assignedTo && <> • {t('مع {name}', { name: row.assignedTo })}</>}{typeof row.waitingMinutes === 'number' && <> • {row.waitingMinutes < 120 ? t('مستني رد من {minutes} دقيقة', { minutes: row.waitingMinutes }) : t('مستني رد من {hours} ساعة', { hours: Math.floor(row.waitingMinutes / 60) })}</>}{row.late && <> <Badge tone="danger">{t('متأخر')}</Badge></>}</p><button onClick={() => setTicket(row.id)} aria-label={t('فتح طلب المساعدة {code}', { code: row.code })}>{t('فتح والرد')}</button></article>; })}</div>
      {before && <button disabled={desk.busy} onClick={() => read(() => load(view, before))}>{t('طلبات أكتر')}</button>}</>}</>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('خدمة العملاء')} roles={['SUPPORT', 'ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <Desk session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>; }
