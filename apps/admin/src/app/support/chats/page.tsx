'use client';
import { msg } from '../../../l10n/text.mjs';
import { useI18n, useT } from '../../../l10n/provider';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { type ChatHistory, conversationState, type InboxRow, kinds, orderCode, orderStates, parseHistory, parseInbox, refreshHistory, roleNames, splitCairo, staffPath, states } from '../../chat.mjs';
import { ChatComposer, ChatMessages } from '../../chat-thread';
import { messagesText } from '../../lengths.mjs';
import RegionScope from '../../region-scope';
import SessionGate from '../../session-gate';
import { plain } from '../../support.mjs';
import { Badge, Empty, Icon, PageHead, Refresh, Segments, Skeleton } from '../../ui';
import { ApiError, type WebSession } from '../../web-session.mjs';
import { Select } from '../../select';

type Kind = '' | 'CUSTOMER_RIDER' | 'CUSTOMER_SHOP' | 'RIDER_SHOP' | 'ANYTHING';
const kindOptions: { value: Kind; label: string }[] = [{ value: '', label: msg('الكل') }, { value: 'CUSTOMER_RIDER', label: kinds.CUSTOMER_RIDER }, { value: 'CUSTOMER_SHOP', label: kinds.CUSTOMER_SHOP }, { value: 'RIDER_SHOP', label: kinds.RIDER_SHOP }, { value: 'ANYTHING', label: kinds.ANYTHING }];
const glyph: Record<string, string> = { CUSTOMER_RIDER: 'rider', CUSTOMER_SHOP: 'store', RIDER_SHOP: 'dispatch', ANYTHING: 'box' };
const message = (e: unknown) => e instanceof ApiError ? (e.status === 503 ? msg('صندوق المحادثات مش مفعّل على السيرفر ده (CHAT_STAFF_INBOX_ENABLED).') : e.status === 404 ? msg('المحادثة دي مش متاحة ليك أو خلص وقتها.') : e.message) : msg('تعذّر الاتصال.');

/** One conversation as staff see it: both sides, reports, hold and a reply as Tayarak support. */
function Conversation({ session, expired, row, changed }: { session: WebSession; expired: () => void; row: InboxRow; changed: () => void }) {
  const { t, date } = useI18n();
  const path = staffPath(row.orderId, row.channel);
  const [page, setPage] = useState<ChatHistory | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [draft, setDraft] = useState(''), [reason, setReason] = useState(''), [done, setDone] = useState('');
  const alive = useRef(true), active = useRef(false), refreshing = useRef<Promise<void> | null>(null), pending = useRef<{ text: string; key: string } | null>(null), expiredRef = useRef(expired);
  expiredRef.current = expired;
  /** One request at a time. What the person presses waits for the background refresh that is running; it is never dropped for it. */
  const work = useCallback(async (action: () => Promise<void>, quiet = false) => {
    if (active.current || (quiet && refreshing.current)) return;
    let refreshed = () => {};
    if (quiet) refreshing.current = new Promise<void>(free => { refreshed = free; });
    else { active.current = true; setBusy(true); await refreshing.current; setError(''); setDone(''); }
    try { await action(); } catch (e) {
      if (!alive.current) return;
      setError(message(e)); if (e instanceof ApiError && e.status === 401) expiredRef.current();
      if (e instanceof ApiError && [401, 403, 404, 503].includes(e.status)) setPage(null);
    } finally { if (quiet) { refreshing.current = null; refreshed(); } else { active.current = false; if (alive.current) setBusy(false); } }
  }, []);
  const load = useCallback(async (older?: number) => {
    const next = parseHistory(await session.request(`${path}${older ? `?before=${older}` : ''}`));
    if (alive.current) setPage(old => older && old ? { ...next, items: [...next.items, ...old.items] } : refreshHistory(old, next));
  }, [session, path]);
  useEffect(() => { alive.current = true; void work(() => load()); const timer = setInterval(() => { if (document.visibilityState === 'visible') void work(() => load(), true); }, 5000); return () => { alive.current = false; clearInterval(timer); }; }, [work, load]);
  const send = (text: string) => void work(async () => {
    const command = pending.current ?? { text, key: crypto.randomUUID() };
    pending.current = command;
    try { await session.request(`${path}/messages`, { method: 'POST', key: command.key, body: { text: command.text } }); } catch (e) { if (e instanceof ApiError && [400, 409].includes(e.status)) pending.current = null; throw e; }
    pending.current = null; setDraft(''); setDone(t('رسالتك وصلت للطرفين باسم دعم طيارك.')); await load(); changed();
  });
  const hold = (held: boolean) => (event: FormEvent) => { event.preventDefault(); const why = plain(reason); if (!why) return; void work(async () => { await session.request(`${path}/hold`, { method: 'POST', body: { held, reason: why } }); setReason(''); setDone(held ? t('المحادثة اتوقفت للطرفين.') : t('المحادثة رجعت مفتوحة.')); await load(); changed(); }); };
  const state = page && conversationState({ ...page, openReports: page.reports.filter(r => r.status === 'OPEN').length });
  const reported = page?.reports.filter(r => r.status === 'OPEN').map(r => r.messageId) ?? [];
  return <article className="panel chat-staff" aria-label={t('محادثة طلب {orderCode}', { orderCode: orderCode(row.orderId) })}>
    <header className="map-heading"><div><h3>{t(kinds[row.kind])} • {t('طلب {code}', { code: orderCode(row.orderId) })}</h3><p>{page?.regionName ?? row.regionName} • {orderStates[page?.orderStatus ?? row.orderStatus] ? t(orderStates[page?.orderStatus ?? row.orderStatus]) : t('حالة الطلب')}{row.isSandbox && <> • {t('تجريبي')}</>}</p></div>{state && <Badge tone={state.tone}>{t(state.label)}</Badge>}</header>
    {page && <ul className="chat-parties" aria-label={t('الأطراف')}>{page.parties.map(p => <li key={p.role}><span>{t(roleNames[p.role])}</span><strong>{p.name}</strong></li>)}</ul>}
    {error && <p role="alert" className="portal-error">{t(error)}</p>}{done && <p role="status" className="info-note">{t(done)}</p>}
    {!page && busy && <Skeleton rows={2} />}
    {page && reported.length > 0 && <div className="chat-alert" role="note"><strong>{t('بلاغات مفتوحة:')}</strong> {page.reports.filter(r => r.status === 'OPEN').map(r => r.reason).join(t('، '))}. {t('القرار من صفحة')} <a href="/support/reports">{t('بلاغات المحادثات')}</a>.</div>}
    {page?.hold && <div className="chat-alert" role="note"><strong>{t('موقوفة:')}</strong> {page.hold.reason} <span className="small-note">{t('اتوقفت في {at}', { at: date(page.hold.createdAt) })}</span></div>}
    {page?.nextBefore && <button disabled={busy} onClick={() => void work(() => load(page.nextBefore!))}>{t('رسايل أقدم')}</button>}
    {page && (page.items.length ? <ChatMessages session={session} path={path} items={page.items} reader="staff" reportedIds={reported} /> : <p className="chat-empty">{t('لسه مفيش رسايل.')}</p>)}
    {page && !['DELIVERED', 'CANCELLED', 'DISPUTED'].includes(page.orderStatus ?? '') && <>
      <ChatComposer draft={draft} setDraft={setDraft} busy={busy} pending={!!pending.current} onSend={send} label={t('رسالة من دعم طيارك')} note={t('الرسالة بتظهر للطرفين باسم «دعم طيارك» وبيوصلهم إشعار بيها. اكتب بهدوء ومن غير بيانات شخصية.')} />
      <form className="chat-hold" onSubmit={hold(!page.held)}><label>{page.held ? t('سبب فتح المحادثة تاني') : t('سبب إيقاف المحادثة للطرفين')}<input maxLength={500} value={reason} disabled={busy} onChange={event => setReason(event.target.value)} placeholder={t('بيتحفظ في سجل المراجعة')} /></label>
        <button className={page.held ? '' : 'danger'} disabled={busy || !plain(reason)}>{page.held ? t('افتح المحادثة') : t('وقّف المحادثة')}</button></form></>}
    <p className="small-note">{t('فتحك للمحادثة بيتسجل باسمك في سجل المراجعة (من غير نص الرسايل). الدعم مش بيعلّم الرسايل إنها اتقرت.')}</p>
  </article>;
}

function Inbox({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const { t, date, locale } = useI18n();
  const [kind, setKind] = useState<Kind>(''), [state, setState] = useState(''), [q, setQ] = useState(''), [search, setSearch] = useState('');
  const [rows, setRows] = useState<InboxRow[] | null>(null), [before, setBefore] = useState<number | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [open, setOpen] = useState<InboxRow | null>(null);
  // Every reading has a number: a new filter or a press starts at once, and the answer of an earlier reading is not shown under it.
  const turn = useRef(0), reading = useRef(false), pages = useRef(1), expiredRef = useRef(expired);
  expiredRef.current = expired;
  const list = useCallback(async (older?: number | null, quiet = false) => {
    if (quiet && reading.current) return;
    const mine = ++turn.current; reading.current = true; if (!quiet) setBusy(true);
    try {
      const read = async (from?: number | null) => parseInbox(await session.request(`staff/chats?${new URLSearchParams({ regionId: region, ...(kind ? { kind } : {}), ...(state ? { state } : {}), ...(search ? { q: search } : {}), ...(from ? { before: String(from) } : {}) })}`));
      let page = await read(older); const items = [...page.items];
      // A background refresh reads again every page the person opened, so the older rows stay and are right.
      for (let more = quiet ? pages.current - 1 : 0; more > 0 && page.nextBefore && mine === turn.current; more--) { page = await read(page.nextBefore); items.push(...page.items); }
      if (mine !== turn.current) return;
      if (!quiet) pages.current = older ? pages.current + 1 : 1;
      setRows(old => older && old ? [...old, ...items] : items); setBefore(page.nextBefore); setError('');
    } catch (e) { if (mine !== turn.current) return; setError(message(e)); if (e instanceof ApiError && e.status === 401) expiredRef.current(); if (!quiet && !older) setRows([]); }
    finally { if (mine === turn.current) { reading.current = false; setBusy(false); } }
  }, [session, region, kind, state, search]);
  useEffect(() => { setRows(null); setBefore(null); pages.current = 1; void list(); const timer = setInterval(() => { if (document.visibilityState === 'visible') void list(null, true); }, 20000); return () => clearInterval(timer); }, [list]);
  const find = (event: FormEvent) => { event.preventDefault(); const code = q.trim().toUpperCase(); if (code && !/^[A-Z0-9]{3,12}$/.test(code)) { setError(t('اكتب كود الطلب (حروف وأرقام بس).')); return; } setOpen(null); setSearch(code); };
  return <>
    <Refresh busy={busy} onClick={() => void list()} />
    <div className="chat-filters">
      <Segments<Kind> label={t('نوع المحادثة')} value={kind} disabled={busy} options={kindOptions} onChange={value => { setOpen(null); setKind(value); }} />
      <label className="inline-field">{t('الحالة')}<Select value={state} disabled={busy} onChange={event => { setOpen(null); setState(event.target.value); }}>{states.map(s => <option key={s.value} value={s.value}>{t(s.label)}</option>)}</Select></label>
      <form onSubmit={find} className="find-form" role="search"><label className="find"><Icon name="search" /><span className="visually-hidden">{t('كود الطلب')}</span><input type="search" value={q} maxLength={12} placeholder={t('كود الطلب')} onChange={event => setQ(event.target.value)} /></label><button disabled={busy}>{t('دوّر')}</button>{search && <button type="button" onClick={() => { setQ(''); setSearch(''); }}>{t('كل الطلبات')}</button>}</form>
    </div>
    <div className="status-area">{busy && <div className="progress" aria-hidden="true" />}{error && <p role="alert" className="portal-error">{t(error)}</p>}</div>
    <div className="chat-desk" data-open={open ? true : undefined}>
      <section className="chat-list" aria-label={t('المحادثات')}>
        {rows === null && <Skeleton rows={3} />}
        {rows?.length === 0 && !error && <Empty icon="chat" title={search ? t('مفيش محادثات للطلب ده') : t('مفيش محادثات هنا')}>{t('المحادثات بتظهر هنا أول ما حد يبعت رسالة في طلب.')}</Empty>}
        <ul>{rows?.map(row => { const s = conversationState(row), selected = open?.orderId === row.orderId && open.channel === row.channel; return <li key={`${row.orderId}:${row.channel}`}>
          <button className="chat-row" aria-current={selected || undefined} onClick={() => setOpen(row)}>
            <span className="chat-row-icon" aria-hidden="true"><Icon name={glyph[row.kind]} /></span>
            <span className="chat-row-main"><span className="chat-row-top"><strong>{t(kinds[row.kind])}</strong><bdi dir="ltr">{orderCode(row.orderId)}</bdi></span>
              <span className="chat-row-preview">{row.last.fromStaff ? t('دعم طيارك') : roleNames[row.last.senderRole] ? t(roleNames[row.last.senderRole]) : t('مشارك')}: {row.last.body}</span>
              <span className="chat-row-meta"><time dateTime={row.last.createdAt}>{locale === 'en' ? date(row.last.createdAt, 'time') : splitCairo(row.last.createdAtCairo)[1]}</time> • {t(messagesText(row.messages))} {s.tone !== 'success' && <Badge tone={s.tone}>{t(s.label)}</Badge>}</span></span>
          </button></li>; })}</ul>
        {before && <button disabled={busy} onClick={() => void list(before)}>{t('محادثات أقدم')}</button>}
      </section>
      <section className="chat-pane" aria-label={t('المحادثة المفتوحة')}>
        {open ? <><button className="chat-back" onClick={() => setOpen(null)}>{t('رجوع للقايمة')}</button><Conversation key={`${open.orderId}:${open.channel}`} session={session} expired={expired} row={open} changed={() => void list(null, true)} /></>
          : <Empty icon="chat" title={t('اختار محادثة')}>{t('بتشوف المحادثة كاملة، وتقدر توقفها أو تكتب للطرفين باسم دعم طيارك.')}</Empty>}
      </section>
    </div></>;
}

export default function Page() {
  const t = useT();
  return <SessionGate title={t('خدمة العملاء')} roles={['SUPPORT', 'ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <>
    <PageHead title={t('المحادثات')} more={t('بتشوف محادثات العميل والمندوب، والعميل والمحل، والمندوب والمحل. محادثات «اطلب أي حاجة» ليها اختيار لوحدها. الأطراف شايفين إن الدعم ممكن يراجع المحادثة.')}>{t('كل محادثات الطلبات في منطقتك.')}</PageHead>
    <RegionScope session={session} expired={expired}>{region => <Inbox session={session} expired={expired} region={region} />}</RegionScope></>}</SessionGate>;
}
