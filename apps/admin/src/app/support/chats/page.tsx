'use client';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { type ChatHistory, conversationState, type InboxRow, kinds, orderCode, orderStates, parseHistory, parseInbox, roleNames, splitCairo, staffPath, states } from '../../chat.mjs';
import { ChatComposer, ChatMessages } from '../../chat-thread';
import RegionScope from '../../region-scope';
import SessionGate from '../../session-gate';
import { moment, plain } from '../../support.mjs';
import { Badge, Empty, Icon, PageHead, Segments, Skeleton } from '../../ui';
import { ApiError, type WebSession } from '../../web-session.mjs';

type Kind = '' | 'CUSTOMER_RIDER' | 'CUSTOMER_SHOP' | 'RIDER_SHOP' | 'ANYTHING';
const kindOptions: { value: Kind; label: string }[] = [{ value: '', label: 'الكل' }, { value: 'CUSTOMER_RIDER', label: kinds.CUSTOMER_RIDER }, { value: 'CUSTOMER_SHOP', label: kinds.CUSTOMER_SHOP }, { value: 'RIDER_SHOP', label: kinds.RIDER_SHOP }, { value: 'ANYTHING', label: kinds.ANYTHING }];
const glyph: Record<string, string> = { CUSTOMER_RIDER: 'rider', CUSTOMER_SHOP: 'store', RIDER_SHOP: 'dispatch', ANYTHING: 'box' };
const message = (e: unknown) => e instanceof ApiError ? (e.status === 503 ? 'صندوق المحادثات مش مفعّل على السيرفر ده (CHAT_STAFF_INBOX_ENABLED).' : e.status === 404 ? 'المحادثة دي مش متاحة ليك أو خلص وقتها.' : e.message) : 'تعذّر الاتصال.';

/** One conversation as staff see it: both sides, reports, hold and a reply as Tayarak support. */
function Conversation({ session, expired, row, changed }: { session: WebSession; expired: () => void; row: InboxRow; changed: () => void }) {
  const path = staffPath(row.orderId, row.channel);
  const [page, setPage] = useState<ChatHistory | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [draft, setDraft] = useState(''), [reason, setReason] = useState(''), [done, setDone] = useState('');
  const alive = useRef(true), active = useRef(false), pending = useRef<{ text: string; key: string } | null>(null);
  const work = useCallback(async (action: () => Promise<void>, quiet = false) => {
    if (active.current) return;
    active.current = true; if (!quiet) { setBusy(true); setError(''); setDone(''); }
    try { await action(); } catch (e) {
      if (!alive.current) return;
      setError(message(e)); if (e instanceof ApiError && e.status === 401) expired();
      if (e instanceof ApiError && [401, 403, 404, 503].includes(e.status)) setPage(null);
    } finally { active.current = false; if (alive.current && !quiet) setBusy(false); }
  }, [expired]);
  const load = useCallback(async (older?: number) => {
    const next = parseHistory(await session.request(`${path}${older ? `?before=${older}` : ''}`));
    if (alive.current) setPage(old => older && old ? { ...next, items: [...next.items, ...old.items] } : next);
  }, [session, path]);
  useEffect(() => { alive.current = true; void work(() => load()); const timer = setInterval(() => { if (document.visibilityState === 'visible') void work(() => load(), true); }, 5000); return () => { alive.current = false; clearInterval(timer); }; }, [work, load]);
  const send = (text: string) => void work(async () => {
    const command = pending.current ?? { text, key: crypto.randomUUID() };
    pending.current = command;
    try { await session.request(`${path}/messages`, { method: 'POST', key: command.key, body: { text: command.text } }); } catch (e) { if (e instanceof ApiError && [400, 409].includes(e.status)) pending.current = null; throw e; }
    pending.current = null; setDraft(''); setDone('رسالتك وصلت للطرفين باسم دعم طيارك.'); await load(); changed();
  });
  const hold = (held: boolean) => (event: FormEvent) => { event.preventDefault(); const why = plain(reason); if (!why) return; void work(async () => { await session.request(`${path}/hold`, { method: 'POST', body: { held, reason: why } }); setReason(''); setDone(held ? 'المحادثة اتوقفت للطرفين.' : 'المحادثة رجعت مفتوحة.'); await load(); changed(); }); };
  const state = page && conversationState({ ...page, openReports: page.reports.filter(r => r.status === 'OPEN').length });
  const reported = page?.reports.filter(r => r.status === 'OPEN').map(r => r.messageId) ?? [];
  return <article className="panel chat-staff" aria-label={`محادثة طلب ${orderCode(row.orderId)}`}>
    <header className="map-heading"><div><h3>{kinds[row.kind]} • طلب <bdi dir="ltr">{orderCode(row.orderId)}</bdi></h3><p>{page?.regionName ?? row.regionName} • {orderStates[page?.orderStatus ?? row.orderStatus] ?? 'حالة الطلب'}{row.isSandbox && ' • تجريبي'}</p></div>{state && <Badge tone={state.tone}>{state.label}</Badge>}</header>
    {page && <ul className="chat-parties" aria-label="الأطراف">{page.parties.map(p => <li key={p.role}><span>{roleNames[p.role]}</span><strong>{p.name}</strong></li>)}</ul>}
    {error && <p role="alert" className="portal-error">{error}</p>}{done && <p role="status" className="info-note">{done}</p>}
    {!page && busy && <Skeleton rows={2} />}
    {page && reported.length > 0 && <div className="chat-alert" role="note"><strong>بلاغات مفتوحة:</strong> {page.reports.filter(r => r.status === 'OPEN').map(r => r.reason).join('، ')}. القرار من صفحة <a href="/support/reports">بلاغات المحادثات</a>.</div>}
    {page?.hold && <div className="chat-alert" role="note"><strong>موقوفة:</strong> {page.hold.reason} <span className="small-note">من {moment(page.hold.createdAt)}</span></div>}
    {page?.nextBefore && <button disabled={busy} onClick={() => void work(() => load(page.nextBefore!))}>رسايل أقدم</button>}
    {page && (page.items.length ? <ChatMessages items={page.items} reader="staff" reportedIds={reported} /> : <p className="chat-empty">لسه مفيش رسايل.</p>)}
    {page && !['DELIVERED', 'CANCELLED', 'DISPUTED'].includes(page.orderStatus ?? '') && <>
      <ChatComposer draft={draft} setDraft={setDraft} busy={busy} pending={!!pending.current} onSend={send} label="رسالة من دعم طيارك" note="الرسالة بتظهر للطرفين باسم «دعم طيارك» وبيوصلهم إشعار بيها. اكتب بهدوء ومن غير بيانات شخصية." />
      <form className="chat-hold" onSubmit={hold(!page.held)}><label>{page.held ? 'سبب فتح المحادثة تاني' : 'سبب إيقاف المحادثة للطرفين'}<input maxLength={500} value={reason} disabled={busy} onChange={event => setReason(event.target.value)} placeholder="بيتحفظ في سجل المراجعة" /></label>
        <button className={page.held ? '' : 'danger'} disabled={busy || !plain(reason)}>{page.held ? 'افتح المحادثة' : 'وقّف المحادثة'}</button></form></>}
    <p className="small-note">فتحك للمحادثة بيتسجل باسمك في سجل المراجعة (من غير نص الرسايل). الدعم مش بيعلّم الرسايل إنها اتقرت.</p>
  </article>;
}

function Inbox({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const [kind, setKind] = useState<Kind>(''), [state, setState] = useState(''), [q, setQ] = useState(''), [search, setSearch] = useState('');
  const [rows, setRows] = useState<InboxRow[] | null>(null), [before, setBefore] = useState<number | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [open, setOpen] = useState<InboxRow | null>(null);
  const active = useRef(false);
  const list = useCallback(async (older?: number | null, quiet = false) => {
    if (active.current) return; active.current = true; if (!quiet) setBusy(true);
    try {
      const params = new URLSearchParams({ regionId: region, ...(kind ? { kind } : {}), ...(state ? { state } : {}), ...(search ? { q: search } : {}), ...(older ? { before: String(older) } : {}) });
      const page = parseInbox(await session.request(`staff/chats?${params}`));
      setRows(old => older && old ? [...old, ...page.items] : page.items); setBefore(page.nextBefore); setError('');
    } catch (e) { setError(message(e)); if (e instanceof ApiError && e.status === 401) expired(); if (!quiet) setRows([]); }
    finally { active.current = false; setBusy(false); }
  }, [session, expired, region, kind, state, search]);
  useEffect(() => { void list(); const timer = setInterval(() => { if (document.visibilityState === 'visible') void list(null, true); }, 20000); return () => clearInterval(timer); }, [list]);
  const find = (event: FormEvent) => { event.preventDefault(); const code = q.trim().toUpperCase(); if (code && !/^[A-Z0-9]{3,12}$/.test(code)) { setError('اكتب كود الطلب (حروف وأرقام بس).'); return; } setOpen(null); setSearch(code); };
  return <>
    <div className="chat-filters">
      <Segments<Kind> label="نوع المحادثة" value={kind} disabled={busy} options={kindOptions} onChange={value => { setOpen(null); setKind(value); }} />
      <label>الحالة<select value={state} disabled={busy} onChange={event => { setOpen(null); setState(event.target.value); }}>{states.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}</select></label>
      <form onSubmit={find} className="chat-search" role="search"><label>كود الطلب<input dir="ltr" value={q} maxLength={12} placeholder="مثال: 7K2QXA" onChange={event => setQ(event.target.value)} /></label><button disabled={busy}>دوّر</button>{search && <button type="button" onClick={() => { setQ(''); setSearch(''); }}>كل الطلبات</button>}</form>
      <button disabled={busy} onClick={() => void list()}><Icon name="refresh" />تحديث</button>
    </div>
    <div className="status-area">{busy && <div className="progress" aria-hidden="true" />}{error && <p role="alert" className="portal-error">{error}</p>}</div>
    <div className="chat-desk" data-open={open ? true : undefined}>
      <section className="chat-list" aria-label="المحادثات">
        {rows === null && <Skeleton rows={3} />}
        {rows?.length === 0 && !error && <Empty title={search ? 'مفيش محادثات للطلب ده' : 'مفيش محادثات هنا'}>المحادثات بتظهر هنا أول ما حد يبعت رسالة في طلب.</Empty>}
        <ul>{rows?.map(row => { const s = conversationState(row), selected = open?.orderId === row.orderId && open.channel === row.channel; return <li key={`${row.orderId}:${row.channel}`}>
          <button className="chat-row" aria-current={selected || undefined} onClick={() => setOpen(row)}>
            <span className="chat-row-icon" aria-hidden="true"><Icon name={glyph[row.kind]} /></span>
            <span className="chat-row-main"><span className="chat-row-top"><strong>{kinds[row.kind]}</strong><bdi dir="ltr">{orderCode(row.orderId)}</bdi></span>
              <span className="chat-row-preview">{row.last.fromStaff ? 'دعم طيارك' : roleNames[row.last.senderRole]}: {row.last.body}</span>
              <span className="chat-row-meta"><time dateTime={row.last.createdAt}>{splitCairo(row.last.createdAtCairo)[1]}</time> • {row.messages} رسالة {s.tone !== 'success' && <Badge tone={s.tone}>{s.label}</Badge>}</span></span>
          </button></li>; })}</ul>
        {before && <button disabled={busy} onClick={() => void list(before)}>محادثات أقدم</button>}
      </section>
      <section className="chat-pane" aria-label="المحادثة المفتوحة">
        {open ? <><button className="chat-back" onClick={() => setOpen(null)}>رجوع للقايمة</button><Conversation key={`${open.orderId}:${open.channel}`} session={session} expired={expired} row={open} changed={() => void list(null, true)} /></>
          : <Empty title="اختار محادثة">بتشوف المحادثة كاملة، وتقدر توقفها أو تكتب للطرفين باسم دعم طيارك.</Empty>}
      </section>
    </div></>;
}

export default function Page() {
  return <SessionGate title="خدمة العملاء" roles={['SUPPORT', 'ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <>
    <PageHead title="المحادثات">كل محادثات الطلبات في منطقتك: العميل والمندوب، العميل والمحل، والمندوب والمحل. محادثات «اطلب أي حاجة» ليها اختيار لوحدها. الأطراف شايفين إن الدعم ممكن يراجع المحادثة.</PageHead>
    <RegionScope session={session} expired={expired}>{region => <Inbox session={session} expired={expired} region={region} />}</RegionScope></>}</SessionGate>;
}
