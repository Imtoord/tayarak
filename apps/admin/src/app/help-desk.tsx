'use client';
import { useI18n, useT } from '../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import { accepted } from './management.mjs';
import RecoveryStatus from './recovery-status';
import { moment, parseTickets, plain, type Ticket, ticketState, topics } from './support.mjs';
import SupportThread from './support-thread';
import { Badge, Empty, PageHead, Skeleton } from './ui';
import { useRecovery } from './use-recovery';
import type { WebSession } from './web-session.mjs';
import { Select } from './select';

/** «المساعدة»: what a shop or a clinic asked Tayarak, and the answers. [clinic]: nothing about orders. */
export default function HelpDesk({ session, expired, clinic = false }: { session: WebSession; expired: () => void; clinic?: boolean }) {
  const { t, locale } = useI18n();
  const work = useRecovery(session, expired, accepted), { read } = work, locked = work.busy || work.uncertain;
  const [rows, setRows] = useState<Ticket[] | null>(null), [before, setBefore] = useState<string | null>(null), [ticket, setTicket] = useState(''), [regions, setRegions] = useState<{ id: string; name: string }[]>([]), [orders, setOrders] = useState<{ id: string; orderCode: string; branchLabel: string }[]>([]), [writing, setWriting] = useState(false), [about, setAbout] = useState('');
  const load = useCallback(async (from?: string | null) => { const page = parseTickets(await session.request(`support/tickets${from ? `?before=${encodeURIComponent(from)}` : ''}`)); setRows(old => from && old ? [...old, ...page.items] : page.items); setBefore(page.nextBefore); }, [session]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (!ticket) read(() => load()); }, [load, ticket]);
  const start = () => read(async () => { const [places, page] = await Promise.all([session.request<{ id: string; name: string }[]>('regions'), clinic ? { items: [] } : session.request<{ items: { id: string; orderCode: string; branchLabel: string }[] }>('vendor-orders?limit=20')]); setRegions(places); setOrders(page.items); setAbout(''); setWriting(true); });
  if (ticket) return <SupportThread key={ticket} session={session} expired={expired} id={ticket} desk={false} onBack={() => setTicket('')} />;
  return <><PageHead title={t('كلّم طيارك')} actions={<button className="primary" disabled={locked} aria-expanded={writing} onClick={() => writing ? setWriting(false) : start()}>{t('اطلب مساعدة')}</button>}>{t('اكتب المشكلة، والرد هيظهر هنا.')}</PageHead><RecoveryStatus {...work} />
    {writing && <section className="panel"><h3>{t('طلب مساعدة جديد')}</h3><form onSubmit={event => { event.preventDefault(); const form = new FormData(event.currentTarget), message = plain(String(form.get('message'))), region = form.get('region'); if (message) work.send('support/tickets', { topic: String(form.get('topic')), message, ...(about ? { orderId: about } : region ? { regionId: String(region) } : {}) }, t('طلبك وصل لطيارك.'), { done: () => setWriting(false), reload: load }); }}>
      <label>{t('المشكلة في إيه؟')}<Select name="topic" required defaultValue=""><option value="" disabled>{t('اختار')}</option>{Object.entries(topics).filter(([value]) => !clinic || ['PAYMENT', 'ACCOUNT', 'OTHER'].includes(value)).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</Select></label>
      {!clinic && <label>{t('عن أنهي طلب؟')}<Select value={about} onChange={event => setAbout(event.target.value)}><option value="">{t('مش عن طلب معين')}</option>{orders.map(row => <option key={row.id} value={row.id}>{t('طلب {code} • {branch}', { code: row.orderCode, branch: row.branchLabel })}</option>)}</Select></label>}
      {!about && regions.length > 1 && <label>{t('المنطقة')}<Select name="region" required defaultValue=""><option value="" disabled>{t('اختار')}</option>{regions.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</Select></label>}
      <label>{t('احكيلنا اللي حصل')}<textarea name="message" rows={4} maxLength={2000} required /></label><div className="button-row"><button className="primary" disabled={locked}>{t('إرسال')}</button><button type="button" disabled={locked} onClick={() => setWriting(false)}>{t('رجوع')}</button></div></form></section>}
    {!rows && work.busy && <Skeleton />}{rows && !rows.length && !writing && <Empty icon="headset" title={t('لسه ماطلبتش مساعدة')}>{clinic ? t('أي مشكلة في العيادة أو الدور أو حسابك، اكتبها وهنرد عليك هنا.') : t('أي مشكلة في طلب أو فلوس أو المنيو، اكتبها وهنرد عليك هنا.')}</Empty>}
    <div className="case-grid">{rows?.map(row => { const state = ticketState(row, false); return <article className="case-card" key={row.id}><header><div><h3>{t(topics[row.topic])}</h3><p>{row.orderCode ? t('رقم {code} • طلب {orderCode}', { code: row.code, orderCode: row.orderCode }) : t('رقم {code}', { code: row.code })}</p></div><Badge tone={state.tone}>{t(state.label)}</Badge></header><p className="preview">{row.preview}</p><p className="small-note">{moment(row.lastMessageAt, locale)}</p><button onClick={() => setTicket(row.id)} aria-label={t('فتح طلب المساعدة {code}', { code: row.code })}>{t('فتح')}</button></article>; })}</div>
    {before && <button disabled={work.busy} onClick={() => read(() => load(before))}>{t('طلبات أقدم')}</button>}</>;
}
