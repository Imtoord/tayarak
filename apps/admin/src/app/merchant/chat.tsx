'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { type ChatHistory, closedReason, parseHistory } from '../chat.mjs';
import { ChatComposer, ChatMessages } from '../chat-thread';
import { ApiError, type WebSession } from '../web-session.mjs';

const reasons = ['كلام مسيء أو تهديد', 'طلب فلوس أو بيانات خاصة', 'إزعاج أو رسايل مكررة', 'سبب تاني'];
type Peer = 'customer' | 'rider';
const quick: Record<Peer, string[]> = {
  customer: ['الطلب بيتجهز دلوقتي', 'في صنف ناقص، هنكلمك ببديل', 'الطلب جاهز ومستني المندوب'],
  rider: ['الطلب جاهز، اتفضل', 'محتاج 5 دقايق كمان', 'الفرع في الدور الأرضي'],
};

/** One conversation of this shop order: with the customer, or with the Rider who carries it. */
function Conversation({ session, id, peer, expired }: { session: WebSession; id: string; peer: Peer; expired: () => void }) {
  const path = `vendor-orders/${encodeURIComponent(id)}/chat${peer === 'rider' ? '/rider' : ''}`;
  const [page, setPage] = useState<ChatHistory | null>(null), [error, setError] = useState(''), [draft, setDraft] = useState(''), [busy, setBusy] = useState(false), [reporting, setReporting] = useState(''), [why, setWhy] = useState(reasons[0]);
  const alive = useRef(true), active = useRef(false), pending = useRef<{ text: string; key: string } | null>(null), expiredRef = useRef(expired);
  expiredRef.current = expired;
  /** One request at a time. A background refresh never blocks the message being typed. */
  const work = useCallback(async (action: () => Promise<void>, quiet = false) => {
    if (active.current) return;
    active.current = true; if (!quiet) { setBusy(true); setError(''); }
    try { await action(); } catch (e) {
      if (!alive.current) return;
      setError(e instanceof ApiError ? (e.status === 404 ? (peer === 'rider' ? 'المحادثة مع المندوب بتفتح لما مندوب يقبل الطلب.' : 'المحادثة مش متاحة للطلب ده.') : e.status === 503 ? 'المحادثات مش مفعّلة دلوقتي.' : e.message) : 'تعذّر الاتصال.');
      if (e instanceof ApiError && [401, 403, 404, 503].includes(e.status)) { setPage(null); if (e.status === 401) expiredRef.current(); }
    } finally { active.current = false; if (alive.current && !quiet) setBusy(false); }
  }, [peer]);
  const load = useCallback(async (older?: number) => {
    const next = parseHistory(await session.request(`${path}${older ? `?before=${older}` : ''}`));
    if (!alive.current) return;
    setPage(old => older && old ? { ...next, items: [...next.items, ...old.items] } : next); setError('');
    // What is on the screen has been seen.
    if (!older && next.unreadCount && next.items.length && document.visibilityState === 'visible') await session.request(`${path}/read`, { method: 'POST', body: { sequence: next.items[next.items.length - 1].sequence } });
  }, [session, path]);
  // Every 5 seconds while the tab is in front.
  useEffect(() => { alive.current = true; void work(() => load()); const timer = setInterval(() => { if (document.visibilityState === 'visible') void work(() => load(), true); }, 5000); return () => { alive.current = false; clearInterval(timer); }; }, [work, load]);
  const send = (text: string) => void work(async () => {
    const command = pending.current ?? { text, key: crypto.randomUUID() };
    pending.current = command;
    // A refused message was never stored, so it can be edited. Only an unknown result keeps the same command.
    try { await session.request(path, { method: 'POST', key: command.key, body: { text: command.text } }); } catch (e) { if (e instanceof ApiError && [400, 409].includes(e.status)) pending.current = null; throw e; }
    pending.current = null; setDraft(''); await load();
  });
  const safety = (action: () => Promise<unknown>) => void work(async () => { await action(); await load(); });
  return <section className="chat-panel" aria-label={peer === 'rider' ? 'المحادثة مع المندوب' : 'المحادثة مع العميل'}>
    {error && <p role="alert" className="portal-error">{error}</p>}
    {page?.nextBefore && <button disabled={busy} onClick={() => void work(() => load(page.nextBefore!))}>رسايل أقدم</button>}
    {page && !page.items.length && <p className="chat-empty">لسه مفيش رسايل. ابدأ برسالة قصيرة أو اختار رد جاهز.</p>}
    {page && <ChatMessages items={page.items} reader="shop" peerRead={page.peerReadSequence} action={row => !row.mine && !row.fromStaff && (reporting === row.id
      ? <span className="chat-report"><label>سبب البلاغ<select value={why} onChange={event => setWhy(event.target.value)}>{reasons.map(text => <option key={text}>{text}</option>)}</select></label><button disabled={busy} onClick={() => safety(async () => { await session.request(`${path}/reports`, { method: 'POST', body: { messageId: row.id, reason: why } }); setReporting(''); })}>إرسال البلاغ</button><button disabled={busy} onClick={() => setReporting('')}>رجوع</button></span>
      : <button className="link-button" disabled={busy} onClick={() => setReporting(row.id)}>بلّغ</button>)} />}
    {page?.closed && <p className="chat-closed" role="status">{closedReason(page)}{page.blocked && !page.held && !page.moderated && <button disabled={busy} onClick={() => safety(() => session.request(`${path}/block`, { method: 'POST', body: { blocked: false } }))}>رجّع الرسايل</button>}</p>}
    {page && !page.closed && <ChatComposer draft={draft} setDraft={setDraft} busy={busy} pending={!!pending.current} onSend={send} quick={quick[peer]}
      note={`متبعتش بيانات طبية أو أرقام بطاقات. الرسايل مش إثبات دفع.${page.staffCanRead ? ' دعم طيارك ممكن يراجع المحادثة للأمان والجودة.' : ''}`}>
      <div className="button-row"><button type="button" className="link-button" disabled={busy} onClick={() => safety(() => session.request(`${path}/block`, { method: 'POST', body: { blocked: true } }))}>وقّف الرسايل</button></div>
    </ChatComposer>}
  </section>;
}

/** The order's conversations, behind one button so a busy list stays short. */
export default function MerchantChat({ session, id, expired, unread }: { session: WebSession; id: string; expired: () => void; unread?: { customer: number; rider: number } }) {
  const [open, setOpen] = useState(false), [peer, setPeer] = useState<Peer>('customer');
  const total = (unread?.customer ?? 0) + (unread?.rider ?? 0);
  return <div className="merchant-chat">
    <button aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? 'اقفل المحادثات' : 'المحادثات'}{!open && total > 0 && <span className="count-pill" aria-label={`${total} رسايل جديدة`}>{total}</span>}</button>
    {open && <><div className="segments chat-tabs" role="group" aria-label="مع مين">{(['customer', 'rider'] as const).map(value => <button key={value} aria-pressed={peer === value} onClick={() => setPeer(value)}>{value === 'customer' ? 'العميل' : 'المندوب'}{(unread?.[value] ?? 0) > 0 && <span className="count-pill">{unread![value]}</span>}</button>)}</div>
      <Conversation key={peer} session={session} id={id} peer={peer} expired={expired} /></>}
  </div>;
}
