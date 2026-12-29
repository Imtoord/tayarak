'use client';
import { msg } from '../../l10n/text.mjs';
import { useT } from '../../l10n/provider';
import { useCallback, useEffect, useRef, useState } from 'react';
import { type ChatHistory, type ChatMessage, closedReason, parseHistory, refreshHistory, withReactions } from '../chat.mjs';
import { ChatComposer, ChatMessages, MessageOptions } from '../chat-thread';
import { preparePicture } from '../picture.mjs';
import { ApiError, type WebSession } from '../web-session.mjs';
import { Select } from '../select';

const reasons = [msg('كلام مسيء أو تهديد'), msg('طلب فلوس أو بيانات خاصة'), msg('إزعاج أو رسايل مكررة'), msg('سبب تاني')];
type Peer = 'customer' | 'rider';
const quick: Record<Peer, string[]> = {
  customer: [msg('الطلب بيتجهز دلوقتي'), msg('في صنف ناقص، هنكلمك ببديل'), msg('الطلب جاهز ومستني المندوب')],
  rider: [msg('الطلب جاهز، اتفضل'), msg('محتاج 5 دقايق كمان'), msg('الفرع في الدور الأرضي')],
};

/** One conversation of this shop order: with the customer, or with the Rider who carries it. */
function Conversation({ session, id, peer, expired }: { session: WebSession; id: string; peer: Peer; expired: () => void }) {
  const t = useT();
  const path = `vendor-orders/${encodeURIComponent(id)}/chat${peer === 'rider' ? '/rider' : ''}`;
  const [page, setPage] = useState<ChatHistory | null>(null), [error, setError] = useState(''), [draft, setDraft] = useState(''), [busy, setBusy] = useState(false), [reporting, setReporting] = useState(''), [replying, setReplying] = useState<ChatMessage | null>(null), [why, setWhy] = useState<string>(reasons[0]);
  const alive = useRef(true), active = useRef(false), refreshing = useRef<Promise<void> | null>(null), pending = useRef<{ text: string; picture?: Blob; replyTo?: string; key: string } | null>(null), expiredRef = useRef(expired);
  expiredRef.current = expired;
  /** One request at a time. What the person presses waits for the background refresh that is running; it is never dropped for it. */
  const work = useCallback(async (action: () => Promise<void>, quiet = false) => {
    if (active.current || (quiet && refreshing.current)) return;
    let refreshed = () => {};
    if (quiet) refreshing.current = new Promise<void>(free => { refreshed = free; });
    else { active.current = true; setBusy(true); await refreshing.current; setError(''); }
    try { await action(); } catch (e) {
      if (!alive.current) return;
      setError(e instanceof ApiError ? (e.status === 404 ? (peer === 'rider' ? t('المحادثة مع المندوب بتفتح لما مندوب يقبل الطلب.') : t('المحادثة مش متاحة للطلب ده.')) : e.status === 503 ? t('المحادثات مش مفعّلة دلوقتي.') : e.message) : t('تعذّر الاتصال.'));
      if (e instanceof ApiError && [401, 403, 404, 503].includes(e.status)) { setPage(null); if (e.status === 401) expiredRef.current(); }
    } finally { if (quiet) { refreshing.current = null; refreshed(); } else { active.current = false; if (alive.current) setBusy(false); } }
  }, [peer, t]);
  const load = useCallback(async (older?: number) => {
    const next = parseHistory(await session.request(`${path}${older ? `?before=${older}` : ''}`));
    if (!alive.current) return;
    setPage(old => older && old ? { ...next, items: [...next.items, ...old.items] } : refreshHistory(old, next)); setError('');
    // What is on the screen has been seen.
    if (!older && next.unreadCount && next.items.length && document.visibilityState === 'visible') await session.request(`${path}/read`, { method: 'POST', body: { sequence: next.items[next.items.length - 1].sequence } });
  }, [session, path]);
  // Every 5 seconds while the tab is in front.
  useEffect(() => { alive.current = true; void work(() => load()); const timer = setInterval(() => { if (document.visibilityState === 'visible') void work(() => load(), true); }, 5000); return () => { alive.current = false; clearInterval(timer); }; }, [work, load]);
  const send = (text: string, file?: File) => void work(async () => {
    // Shrunk in the browser first; a picture that cannot be read never becomes a pending message.
    const command = pending.current ?? { text, picture: file && await preparePicture(file), replyTo: replying?.id, key: crypto.randomUUID() };
    pending.current = command;
    // A refused message was never stored, so it can be edited. Only an unknown result keeps the same command.
    try { if (command.picture) await session.request(`${path}/photos${command.replyTo ? `?replyTo=${encodeURIComponent(command.replyTo)}` : ''}`, { method: 'POST', key: command.key, picture: command.picture }); else await session.request(path, { method: 'POST', key: command.key, body: { text: command.text, ...(command.replyTo && { replyTo: command.replyTo }) } }); } catch (e) { if (e instanceof ApiError && [400, 409, 413, 415].includes(e.status)) pending.current = null; throw e; }
    pending.current = null; setReplying(null); if (!command.picture) setDraft(''); await load();
  });
  const react = (row: ChatMessage, emoji: string | null) => void work(async () => { const answer = await session.request(`${path}/reactions`, { method: 'POST', body: { messageId: row.id, emoji } }); if (alive.current) setPage(old => withReactions(old, answer)); });
  const reply = (row: ChatMessage) => { setReplying(row); document.getElementById('chat-draft')?.focus(); };
  const safety = (action: () => Promise<unknown>) => void work(async () => { await action(); await load(); });
  return <section className="chat-panel" aria-label={peer === 'rider' ? t('المحادثة مع المندوب') : t('المحادثة مع العميل')}>
    {error && <p role="alert" className="portal-error">{t(error)}</p>}
    {page?.nextBefore && <button disabled={busy} onClick={() => void work(() => load(page.nextBefore!))}>{t('رسايل أقدم')}</button>}
    {page && !page.items.length && <p className="chat-empty">{t('لسه مفيش رسايل. ابدأ برسالة قصيرة أو اختار رد جاهز.')}</p>}
    {page && <ChatMessages session={session} path={path} items={page.items} reader="shop" peerRead={page.peerReadSequence} action={row => reporting === row.id
      ? <span className="chat-report"><label>{t('سبب البلاغ')}<Select value={why} onChange={event => setWhy(event.target.value)}>{reasons.map(text => <option key={text} value={text}>{t(text)}</option>)}</Select></label><button disabled={busy} onClick={() => safety(async () => { await session.request(`${path}/reports`, { method: 'POST', body: { messageId: row.id, reason: why } }); setReporting(''); })}>{t('إرسال البلاغ')}</button><button disabled={busy} onClick={() => setReporting('')}>{t('رجوع')}</button></span>
      : <MessageOptions row={row} busy={busy} answer={!page.closed && !pending.current} onReply={() => reply(row)} onReact={emoji => react(row, emoji)} onReport={row.mine || row.fromStaff ? undefined : () => setReporting(row.id)} />} />}
    {page?.closed && <p className="chat-closed" role="status">{t(closedReason(page))}{page.blockedByMe && !page.held && !page.moderated && <button disabled={busy} onClick={() => safety(() => session.request(`${path}/block`, { method: 'POST', body: { blocked: false } }))}>{t('رجّع الرسايل')}</button>}</p>}
    {page && !page.closed && <ChatComposer draft={draft} setDraft={setDraft} busy={busy} pending={!!pending.current} onSend={send} onPhoto={file => send('', file)} quote={replying} onUnquote={() => setReplying(null)} quick={quick[peer].map(text => t(text))}
      note={t('متبعتش بيانات طبية أو أرقام بطاقات. الرسايل مش إثبات دفع.') + (page.staffCanRead ? ' ' + t('دعم طيارك ممكن يراجع المحادثة للأمان والجودة.') : '')}>
      <div className="button-row"><button type="button" className="link-button" disabled={busy} onClick={() => safety(() => session.request(`${path}/block`, { method: 'POST', body: { blocked: true } }))}>{t('وقّف الرسايل')}</button></div>
    </ChatComposer>}
  </section>;
}

/** The order's conversations, behind one button so a busy list stays short. */
export default function MerchantChat({ session, id, expired, unread }: { session: WebSession; id: string; expired: () => void; unread?: { customer: number; rider: number } }) {
  const t = useT();
  const [open, setOpen] = useState(false), [peer, setPeer] = useState<Peer>('customer');
  const total = (unread?.customer ?? 0) + (unread?.rider ?? 0);
  return <div className="merchant-chat">
    <button aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? t('اقفل المحادثات') : t('المحادثات')}{!open && total > 0 && <span className="count-pill" aria-label={t('{total} رسايل جديدة', { total })}>{total}</span>}</button>
    {open && <><div className="segments chat-tabs" role="group" aria-label={t('مع مين')}>{(['customer', 'rider'] as const).map(value => <button key={value} aria-pressed={peer === value} onClick={() => setPeer(value)}>{value === 'customer' ? t('العميل') : t('المندوب')}{(unread?.[value] ?? 0) > 0 && <span className="count-pill">{unread![value]}</span>}</button>)}</div>
      <Conversation key={peer} session={session} id={id} peer={peer} expired={expired} /></>}
  </div>;
}
