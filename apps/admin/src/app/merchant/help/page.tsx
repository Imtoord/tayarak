'use client';
import { useCallback, useEffect, useState } from 'react';
import { accepted } from '../../management.mjs';
import RecoveryStatus from '../../recovery-status';
import SessionGate from '../../session-gate';
import { moment, parseTickets, plain, type Ticket, ticketState, topics } from '../../support.mjs';
import SupportThread from '../../support-thread';
import { Badge, Empty, Icon, PageHead, Skeleton } from '../../ui';
import { useRecovery } from '../../use-recovery';
import type { WebSession } from '../../web-session.mjs';

function Help({ session, expired }: { session: WebSession; expired: () => void }) {
  const work = useRecovery(session, expired, accepted), { read } = work, locked = work.busy || work.uncertain;
  const [rows, setRows] = useState<Ticket[] | null>(null), [before, setBefore] = useState<string | null>(null), [ticket, setTicket] = useState(''), [regions, setRegions] = useState<{ id: string; name: string }[]>([]), [orders, setOrders] = useState<{ id: string; orderCode: string; branchLabel: string }[]>([]), [writing, setWriting] = useState(false), [about, setAbout] = useState('');
  const load = useCallback(async (from?: string | null) => { const page = parseTickets(await session.request(`support/tickets${from ? `?before=${encodeURIComponent(from)}` : ''}`)); setRows(old => from && old ? [...old, ...page.items] : page.items); setBefore(page.nextBefore); }, [session]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (!ticket) read(() => load()); }, [load, ticket]);
  const start = () => read(async () => { const [places, page] = await Promise.all([session.request<{ id: string; name: string }[]>('regions'), session.request<{ items: { id: string; orderCode: string; branchLabel: string }[] }>('vendor-orders?limit=20')]); setRegions(places); setOrders(page.items); setAbout(''); setWriting(true); });
  if (ticket) return <SupportThread key={ticket} session={session} expired={expired} id={ticket} desk={false} onBack={() => setTicket('')} />;
  return <><PageHead title="كلّم طيارك" actions={<button className="primary" disabled={locked} aria-expanded={writing} onClick={() => writing ? setWriting(false) : start()}>اطلب مساعدة</button>}>اكتب المشكلة، والرد هيظهر هنا.</PageHead><RecoveryStatus {...work} />
    {writing && <section className="panel"><h3>طلب مساعدة جديد</h3><form onSubmit={event => { event.preventDefault(); const form = new FormData(event.currentTarget), message = plain(String(form.get('message'))), region = form.get('region'); if (message) work.send('support/tickets', { topic: String(form.get('topic')), message, ...(about ? { orderId: about } : region ? { regionId: String(region) } : {}) }, 'طلبك وصل لطيارك.', async () => { setWriting(false); await load(); }); }}>
      <label>المشكلة في إيه؟<select name="topic" required defaultValue=""><option value="" disabled>اختار</option>{Object.entries(topics).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label>عن أنهي طلب؟<select value={about} onChange={event => setAbout(event.target.value)}><option value="">مش عن طلب معين</option>{orders.map(row => <option key={row.id} value={row.id}>طلب {row.orderCode} • {row.branchLabel}</option>)}</select></label>
      {!about && regions.length > 1 && <label>المنطقة<select name="region" required defaultValue=""><option value="" disabled>اختار</option>{regions.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>}
      <label>احكيلنا اللي حصل<textarea name="message" rows={4} maxLength={2000} required /></label><div className="button-row"><button className="primary" disabled={locked}>إرسال</button><button type="button" disabled={locked} onClick={() => setWriting(false)}>رجوع</button></div></form></section>}
    {!rows && work.busy && <Skeleton />}{rows && !rows.length && !writing && <Empty title="لسه ماطلبتش مساعدة"><Icon name="chat" /></Empty>}
    <div className="case-grid">{rows?.map(row => { const state = ticketState(row, false); return <article className="case-card" key={row.id}><header><div><h3>{topics[row.topic]}</h3><p>رقم {row.code}{row.orderCode && ` • طلب ${row.orderCode}`}</p></div><Badge tone={state.tone}>{state.label}</Badge></header><p className="preview">{row.preview}</p><p className="small-note">{moment(row.lastMessageAt)}</p><button onClick={() => setTicket(row.id)} aria-label={`فتح طلب المساعدة ${row.code}`}>فتح</button></article>; })}</div>
    {before && <button disabled={work.busy} onClick={() => read(() => load(before))}>طلبات أقدم</button>}</>;
}
export default function Page() { return <SessionGate title="المساعدة" roles={['MERCHANT']}>{(session, expired) => <Help session={session} expired={expired} />}</SessionGate>; }
