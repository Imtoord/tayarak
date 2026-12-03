'use client';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { plain } from '../support.mjs';
import { ApiError, type WebSession } from '../web-session.mjs';

type Message = { id: string; sequence: number; body: string; mine: boolean; createdAtCairo: string };
type History = { items: Message[]; closed: boolean; isSandbox: boolean; nextBefore: number | null; unreadCount: number };
const reasons = ['كلام مسيء أو تهديد', 'طلب فلوس أو بيانات خاصة', 'إزعاج أو رسايل مكررة', 'سبب تاني'];

function Conversation({ session, id, expired }: { session: WebSession; id: string; expired: () => void }) {
  const path = `vendor-orders/${encodeURIComponent(id)}/chat`;
  const [page, setPage] = useState<History | null>(null), [error, setError] = useState(''), [draft, setDraft] = useState(''), [busy, setBusy] = useState(false), [reported, setReported] = useState(''), [why, setWhy] = useState(reasons[0]);
  const alive = useRef(true), active = useRef(false), pending = useRef<{ text: string; key: string } | null>(null), expiredRef = useRef(expired);
  expiredRef.current = expired;
  /** One request at a time. A background refresh never blocks the message being typed. */
  const work = useCallback(async (action: () => Promise<void>, quiet = false) => {
    if (active.current) return;
    active.current = true; if (!quiet) { setBusy(true); setError(''); }
    try { await action(); } catch (e) {
      if (!alive.current) return;
      setError(e instanceof ApiError ? e.message : 'تعذّر الاتصال.');
      if (e instanceof ApiError && [401, 403, 404, 503].includes(e.status)) { setPage(null); if (e.status === 401) expiredRef.current(); }
    } finally { active.current = false; if (alive.current && !quiet) setBusy(false); }
  }, []);
  const load = useCallback(async (older?: number) => {
    const next = await session.request<History>(`${path}${older ? `?before=${older}` : ''}`);
    if (!alive.current) return;
    setPage(old => older && old ? { ...next, items: [...next.items, ...old.items] } : next); setError('');
    // What is on the screen has been seen.
    if (!older && next.unreadCount && next.items.length && document.visibilityState === 'visible') await session.request(`${path}/read`, { method: 'POST', body: { sequence: next.items[next.items.length - 1].sequence } });
  }, [session, path]);
  useEffect(() => { alive.current = true; void work(() => load()); const timer = setInterval(() => { if (document.visibilityState === 'visible') void work(() => load(), true); }, 15000); return () => { alive.current = false; clearInterval(timer); }; }, [work, load]);
  const send = (event: FormEvent) => { event.preventDefault(); void work(async () => {
    const command = pending.current ?? { text: plain(draft), key: crypto.randomUUID() };
    if (!command.text) return;
    pending.current = command;
    // A refused message was never stored, so it can be edited. Only an unknown result keeps the same command.
    try { await session.request(path, { method: 'POST', key: command.key, body: { text: command.text } }); } catch (e) { if (e instanceof ApiError && [400, 409].includes(e.status)) pending.current = null; throw e; }
    pending.current = null; setDraft(''); await load();
  }); };
  const safety = (action: () => Promise<unknown>) => void work(async () => { await action(); await load(); });
  return <section aria-label="محادثة العميل" className="chat">
    {error && <p role="alert" className="portal-error">{error}</p>}{page?.nextBefore && <button disabled={busy} onClick={() => void work(() => load(page.nextBefore!))}>رسايل أقدم</button>}{page && !page.items.length && <p>لسه مفيش رسايل.</p>}
    <ol className="messages">{page?.items.map(row => <li key={row.id} data-side={row.mine ? 'staff' : 'asker'}><strong>{row.mine ? 'أنت' : 'العميل'}</strong><p>{row.body}</p><time>{row.createdAtCairo}</time>
      {!row.mine && (reported === row.id ? <div className="button-row"><label>سبب البلاغ<select value={why} onChange={event => setWhy(event.target.value)}>{reasons.map(text => <option key={text}>{text}</option>)}</select></label><button disabled={busy} onClick={() => safety(async () => { await session.request(`${path}/reports`, { method: 'POST', body: { messageId: row.id, reason: why } }); setReported(''); })}>إرسال البلاغ</button><button disabled={busy} onClick={() => setReported('')}>رجوع</button></div> : <button disabled={busy} onClick={() => setReported(row.id)}>بلّغ عن الرسالة</button>)}</li>)}</ol>
    {page?.closed && <p>المحادثة مقفولة دلوقتي.</p>}
    {page?.isSandbox && !page.closed && <form onSubmit={send}><label>رسالتك<textarea rows={2} maxLength={1000} value={draft} disabled={busy || !!pending.current} onChange={event => setDraft(event.target.value)} /></label><p className="small-note">متبعتش بيانات طبية أو أرقام بطاقات. الرسايل مش إثبات دفع.</p>
      <div className="button-row"><button className="primary" disabled={busy || !plain(draft)}>{pending.current ? 'ابعت نفس الرسالة تاني' : 'إرسال'}</button><button type="button" disabled={busy} onClick={() => safety(() => session.request(`${path}/block`, { method: 'POST', body: { blocked: true } }))}>وقّف الرسايل</button><button type="button" disabled={busy} onClick={() => safety(() => session.request(`${path}/block`, { method: 'POST', body: { blocked: false } }))}>رجّع الرسايل</button></div></form>}</section>;
}
export default function MerchantChat(props: { session: WebSession; id: string; expired: () => void }) {
  const [open, setOpen] = useState(false);
  return <><button aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? 'اقفل المحادثة' : 'محادثة العميل'}</button>{open && <Conversation {...props} />}</>;
}
