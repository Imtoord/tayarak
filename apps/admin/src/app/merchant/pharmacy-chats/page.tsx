'use client';
import { msg } from '../../../l10n/text.mjs';
import { useT } from '../../../l10n/provider';
import { useCallback, useEffect, useRef, useState } from 'react';
import { type ChatHistory, closedReason, parseHistory, refreshHistory } from '../../chat.mjs';
import { ChatComposer, ChatMessages } from '../../chat-thread';
import { chatTexts, closedNotice, conversationLine, onlyPharmacies, parseConversations, type PharmacyConversations } from '../../pharmacy-chat.mjs';
import { preparePicture } from '../../picture.mjs';
import SessionGate from '../../session-gate';
import { Badge, Empty, Icon, PageHead, Skeleton } from '../../ui';
import { Select } from '../../select';
import { ApiError, type WebSession } from '../../web-session.mjs';

/**
 * «محادثات العملاء» for a shop's staff: since 18 December 2026 every shop where shop chat is open (docs/production/SHOP_CHAT.md),
 * customers asking before they order. First made for a pharmacy's staff (owner, 17 December 2026; docs/production/PHARMACY_CHAT.md): customers ask a
 * question without an order, with text and photos. A conversation only, never a medicine order, price or reservation.
 */
const reasons = [msg('كلام مسيء أو تهديد'), msg('طلب فلوس أو بيانات خاصة'), msg('إزعاج أو رسايل مكررة'), msg('سبب تاني')];

function Thread({ session, id, days, category, expired, onRead }: { session: WebSession; id: string; days: number; category: string; expired: () => void; onRead: () => void }) {
  const t = useT();
  const path = `pharmacy-chats/${encodeURIComponent(id)}/chat`;
  const [page, setPage] = useState<ChatHistory | null>(null), [error, setError] = useState(''), [draft, setDraft] = useState(''), [busy, setBusy] = useState(false), [reporting, setReporting] = useState(''), [why, setWhy] = useState<string>(reasons[0]);
  const alive = useRef(true), active = useRef(false), refreshing = useRef<Promise<void> | null>(null), pending = useRef<{ text: string; picture?: Blob; key: string } | null>(null), expiredRef = useRef(expired), readRef = useRef(onRead);
  expiredRef.current = expired; readRef.current = onRead;
  /** One request at a time. What the person presses waits for the background refresh that is running; it is never dropped for it. */
  const work = useCallback(async (action: () => Promise<void>, quiet = false) => {
    if (active.current || (quiet && refreshing.current)) return;
    let refreshed = () => {};
    if (quiet) refreshing.current = new Promise<void>(free => { refreshed = free; });
    else { active.current = true; setBusy(true); await refreshing.current; setError(''); }
    try { await action(); } catch (e) {
      if (!alive.current) return;
      setError(e instanceof ApiError ? (e.status === 404 ? t('المحادثة دي مش متاحة لحسابك.') : e.status === 503 ? (category === 'PHARMACY' ? t('محادثات الصيدليات مقفولة دلوقتي.') : t('محادثات المحلات مقفولة دلوقتي.')) : e.message) : t('تعذّر الاتصال.'));
      if (e instanceof ApiError && [401, 403, 404, 503].includes(e.status)) { setPage(null); if (e.status === 401) expiredRef.current(); }
    } finally { if (quiet) { refreshing.current = null; refreshed(); } else { active.current = false; if (alive.current) setBusy(false); } }
  }, [t]);
  const load = useCallback(async (older?: number) => {
    const next = parseHistory(await session.request(`${path}${older ? `?before=${older}` : ''}`));
    if (!alive.current) return;
    setPage(old => older && old ? { ...next, items: [...next.items, ...old.items] } : refreshHistory(old, next)); setError('');
    // What is on the screen has been seen.
    if (!older && next.unreadCount && next.items.length && document.visibilityState === 'visible') { await session.request(`${path}/read`, { method: 'POST', body: { sequence: next.items[next.items.length - 1].sequence } }); readRef.current(); }
  }, [session, path]);
  // Every 5 seconds while the tab is in front.
  useEffect(() => { alive.current = true; void work(() => load()); const timer = setInterval(() => { if (document.visibilityState === 'visible') void work(() => load(), true); }, 5000); return () => { alive.current = false; clearInterval(timer); }; }, [work, load]);
  const send = (text: string, file?: File) => void work(async () => {
    // Shrunk in the browser first; a picture that cannot be read never becomes a pending message.
    const command = pending.current ?? { text, picture: file && await preparePicture(file), key: crypto.randomUUID() };
    pending.current = command;
    // A refused message was never stored, so it can be edited. Only an unknown result keeps the same command.
    try { if (command.picture) await session.request(`${path}/photos`, { method: 'POST', key: command.key, picture: command.picture }); else await session.request(path, { method: 'POST', key: command.key, body: { text: command.text } }); } catch (e) { if (e instanceof ApiError && [400, 409, 413, 415].includes(e.status)) pending.current = null; throw e; }
    pending.current = null; if (!command.picture) setDraft(''); await load();
  });
  const safety = (action: () => Promise<unknown>) => void work(async () => { await action(); await load(); });
  return <section className="chat-panel" aria-label={t('المحادثة مع العميل')}>
    {error && <p role="alert" className="portal-error">{error}</p>}
    {page?.nextBefore && <button disabled={busy} onClick={() => void work(() => load(page.nextBefore!))}>{t('رسايل أقدم')}</button>}
    {!page && !error && <Skeleton rows={2} />}
    {page && !page.items.length && <p className="chat-empty">{t('لسه مفيش رسايل.')}</p>}
    {page && <ChatMessages session={session} path={path} items={page.items} reader="shop" peerRead={page.peerReadSequence} action={row => !row.mine && !row.fromStaff && (reporting === row.id
      ? <span className="chat-report"><label>{t('سبب البلاغ')}<Select value={why} onChange={event => setWhy(event.target.value)}>{reasons.map(text => <option key={text} value={text}>{t(text)}</option>)}</Select></label><button disabled={busy} onClick={() => safety(async () => { await session.request(`${path}/reports`, { method: 'POST', body: { messageId: row.id, reason: why } }); setReporting(''); })}>{t('إرسال البلاغ')}</button><button disabled={busy} onClick={() => setReporting('')}>{t('رجوع')}</button></span>
      : <button className="link-button" disabled={busy} onClick={() => setReporting(row.id)}>{t('بلّغ')}</button>)} />}
    {page?.closed && <p className="chat-closed" role="status">{t(closedReason(page))}{page.blockedByMe && !page.moderated && <button disabled={busy} onClick={() => safety(() => session.request(`${path}/block`, { method: 'POST', body: { blocked: false } }))}>{t('رجّع الرسايل')}</button>}</p>}
    {page && !page.closed && <ChatComposer draft={draft} setDraft={setDraft} busy={busy} pending={!!pending.current} onSend={send} onPhoto={file => send('', file)} quick={chatTexts(category).quick.map(text => t(text))} note={t(chatTexts(category).note, { days })}>
      <div className="button-row"><button type="button" className="link-button" disabled={busy} onClick={() => safety(() => session.request(`${path}/block`, { method: 'POST', body: { blocked: true } }))}>{t('وقّف الرسايل')}</button></div>
    </ChatComposer>}
  </section>;
}

function PharmacyChats({ session, expired }: { session: WebSession; expired: () => void }) {
  const t = useT();
  const [data, setData] = useState<PharmacyConversations | null>(null), [open, setOpen] = useState(''), [error, setError] = useState('');
  const load = useCallback(async () => {
    try { setData(parseConversations(await session.request('pharmacy-chats'))); setError(''); }
    catch (e) { if (e instanceof ApiError && e.status === 401) expired(); setError(e instanceof ApiError && e.status === 503 ? t('المحادثات مش مفعّلة دلوقتي.') : e instanceof Error ? e.message : t('تعذّر الاتصال.')); }
  }, [session, expired, t]);
  // The list every 15 seconds while the tab is in front.
  useEffect(() => { void load(); const timer = setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 15000); return () => clearInterval(timer); }, [load]);
  const closed = data ? closedNotice(data) : '';
  return <><PageHead title={t('محادثات العملاء')} actions={<button onClick={() => void load()}><Icon name="refresh" /><span className="label">{t('تحديث')}</span></button>}>{data && !onlyPharmacies(data) ? t('عملاء بيسألوا المحل قبل ما يطلبوا، بالكلام والصور. الطلب نفسه بيتعمل من التطبيق.') : t('عملاء بيسألوا الصيدلية من غير طلب. للأسئلة بس: مفيش بيع أو حجز أو سعر دوا من هنا.')}</PageHead>
    {error && <p role="alert" className="portal-error">{error}</p>}
    {!data && !error && <Skeleton />}
    {closed && <p className="info-note" role="status">{t(closed)}</p>}
    {data && data.branches.length > 0 && !data.items.length && <Empty title={t('لسه مفيش محادثات')}>{data && !onlyPharmacies(data) ? t('أول ما عميل يكتب للمحل هتظهر هنا، ويوصلك إشعار.') : t('أول ما عميل يكتب للصيدلية هتظهر هنا، ويوصلك إشعار.')}</Empty>}
    {data && data.items.length > 0 && <div className="chat-desk" data-open={open ? true : undefined}>
      <section className="chat-list" aria-label={t('المحادثات')}><ul>{data.items.map(row => { const line = conversationLine(row); return <li key={row.id}>
        <button className="chat-row" aria-current={open === row.id || undefined} onClick={() => setOpen(row.id)}>
          <span className="chat-row-icon" aria-hidden="true"><Icon name="chat" /></span>
          <span className="chat-row-main"><span className="chat-row-top"><strong>{line.who ?? t('عميل')}</strong>{row.unread > 0 && <span className="count-pill" aria-label={t('{total} رسايل جديدة', { total: row.unread })}>{row.unread}</span>}</span>
            <span className="chat-row-preview">{line.preview.key ? t(line.preview.key, line.preview.params) : line.preview.params.text}</span>
            <span className="chat-row-meta">{line.branch}{row.last?.createdAtCairo && <> • {row.last.createdAtCairo}</>} {row.closed && <Badge>{t('مقفولة')}</Badge>}</span></span>
        </button></li>; })}</ul></section>
      <section className="chat-pane" aria-label={t('المحادثة المفتوحة')}>
        {open ? <><button className="chat-back" onClick={() => setOpen('')}>{t('رجوع للقايمة')}</button><Thread key={open} session={session} id={open} days={data.retentionDays} category={data.items.find(row => row.id === open)?.category ?? 'PHARMACY'} expired={expired} onRead={() => void load()} /></> : <Empty title={t('اختار محادثة علشان ترد')} />}
      </section>
    </div>}
  </>;
}

export default function Page() {
  return <SessionGate title={msg('محادثات العملاء')} roles={['MERCHANT']}>{(session, expired) => <PharmacyChats session={session} expired={expired} />}</SessionGate>;
}
