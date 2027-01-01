'use client';
import { useI18n, useT } from '../l10n/provider';
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { PrivatePhoto } from './private-photo';
import type { WebSession } from './web-session.mjs';
import { author, type ChatMessage, messageParts, type Quoted, reactionEmojis, type Reader, side, splitCairo } from './chat.mjs';
import { plain } from './support.mjs';
import { InvoiceDetails } from './invoice-view';
import { Icon } from './ui';

/** A message's words, with a phone number in them ready to call. */
function Words({ body, links = true }: { body: string; links?: boolean }) {
  return <>{messageParts(body).map((part, i) => {
    if (!part.dial) return part.text;
    const number = <bdi key={i} dir="ltr" className="chat-number">{part.text}</bdi>;
    return links ? <a key={i} href={`tel:${part.dial}`}>{number}</a> : number;
  })}</>;
}

/** The answered message, small, above an answer or above the box to write in. */
export function Quote({ row, reader }: { row: Quoted; reader: Reader }) {
  const t = useT();
  return <blockquote className="chat-quote"><strong>{t(author(row, reader))}</strong><span>{row.photo ? t('صورة') : <Words body={row.body} links={false} />}</span></blockquote>;
}

/** What the shop can do with one message, behind one button so the conversation stays easy to read. */
export function MessageOptions({ row, busy, answer, onReply, onReact, onReport }: { row: ChatMessage; busy: boolean; /** The conversation is open for writing. */ answer: boolean; onReply: () => void; onReact: (emoji: string | null) => void; onReport?: () => void }) {
  const t = useT();
  const [open, setOpen] = useState(false), [copied, setCopied] = useState(false);
  const then = (action: () => void) => () => { setOpen(false); action(); };
  return <><button className="link-button" aria-expanded={open} onClick={() => { setOpen(value => !value); setCopied(false); }}>{t('خيارات')}</button>
    {open && <span className="chat-options">
      {answer && row.reactions && <span className="chat-react" role="group" aria-label={t('تفاعل')}>{reactionEmojis.map(emoji => { const mine = row.reactions!.some(r => r.emoji === emoji && r.mine); return <button key={emoji} aria-pressed={mine} disabled={busy} onClick={then(() => onReact(mine ? null : emoji))}>{emoji}</button>; })}</span>}
      {answer && row.reactions && <button className="link-button" disabled={busy} onClick={then(onReply)}>{t('رد على الرسالة')}</button>}
      {!row.photo && <button className="link-button" onClick={() => void navigator.clipboard?.writeText(row.body).then(() => setCopied(true))}>{copied ? t('اتنسخت') : t('نسخ الرسالة')}</button>}
      {onReport && <button className="link-button" disabled={busy} onClick={then(onReport)}>{t('بلّغ')}</button>}
    </span>}</>;
}

/**
 * The messages of one conversation, oldest first, with a day heading when the day changes. A picture is read with the
 * session from `path`, the conversation's own address.
 */
export function ChatMessages({ session, path, items, reader, peerRead = 0, reportedIds = [], action, below }: { session: WebSession; path: string; items: ChatMessage[]; reader: Reader; peerRead?: number; reportedIds?: string[]; action?: (row: ChatMessage) => ReactNode; /** Under the message itself, such as an invoice's own buttons. */ below?: (row: ChatMessage) => ReactNode }) {
  const { t, date: format, locale } = useI18n();
  // Opens at the newest message and follows new ones, also once their pictures arrive, unless the reader scrolled up to
  // older ones. A message of one's own is always shown.
  const log = useRef<HTMLOListElement>(null), atEnd = useRef(true), newest = items.at(-1), last = newest?.id ?? '', mine = !!newest?.mine;
  const toEnd = () => { const box = log.current; if (box) box.scrollTop = box.scrollHeight; };
  useEffect(() => { if (last && (atEnd.current || mine)) { atEnd.current = true; toEnd(); } }, [last, mine]);
  let day = '';
  return <ol ref={log} onScroll={event => { const box = event.currentTarget; atEnd.current = box.scrollHeight - box.scrollTop - box.clientHeight < 48; }} onLoadCapture={() => { if (atEnd.current) toEnd(); }} className="chat-log" data-reader={reader} aria-label={t('الرسايل')}>{items.flatMap(row => {
    const [date, time] = locale === 'en' ? [format(row.createdAt, 'date'), format(row.createdAt, 'time')] : splitCairo(row.createdAtCairo), out: ReactNode[] = [];
    if (date && date !== day) { day = date; out.push(<li key={`day-${row.id}`} className="chat-day" aria-hidden="true"><span>{date}</span></li>); }
    const where = side(row, reader), read = reader === 'shop' && row.mine && row.sequence <= peerRead;
    out.push(<li key={row.id} className="chat-bubble" data-side={where} data-reported={reportedIds.includes(row.id) || undefined}>
      {(where !== 'end' || reader === 'staff') && <strong>{t(author(row, reader))}</strong>}
      {row.replyTo && <Quote row={row.replyTo} reader={reader} />}
      {row.photo ? <PrivatePhoto session={session} path={`${path}/photos/${encodeURIComponent(row.id)}`} label={t('صورة في المحادثة')} size={180} /> : row.invoice ? <InvoiceDetails invoice={row.invoice} /> : <p><Words body={row.body} /></p>}
      {below?.(row)}
      {!!row.reactions?.length && <ul className="chat-reactions" aria-label={t('تفاعل')}>{row.reactions.map(r => <li key={r.emoji} data-mine={r.mine || undefined}>{r.emoji}{r.count > 1 && ` ${r.count}`}</li>)}</ul>}
      <footer><time dateTime={row.createdAt}>{time || row.createdAtCairo}</time>{reader === 'shop' && row.mine && <span className="chat-tick" data-read={read || undefined}>{read ? t('اتقرت ✓✓') : t('اتبعتت ✓')}</span>}{action?.(row)}</footer>
    </li>);
    return out;
  })}</ol>;
}

/** The box to write in. An unconfirmed send keeps its text and key until it is confirmed. */
export function ChatComposer({ draft, setDraft, busy, pending, onSend, onPhoto, label, quick = [], note, quote, onUnquote, children }: { /** The message being answered. */ quote?: Quoted | null; onUnquote?: () => void; onPhoto?: (file: File) => void; draft: string; setDraft: (value: string) => void; busy: boolean; pending: boolean; onSend: (text: string) => void; label?: string; quick?: string[]; note?: string; children?: ReactNode }) {
  const t = useT();
  const submit = (event: FormEvent) => { event.preventDefault(); const value = plain(draft); if (value) onSend(value); };
  return <form className="chat-composer" onSubmit={submit}>
    {!pending && !draft && quick.length > 0 && <div className="chat-quick" role="group" aria-label={t('ردود جاهزة')}>{quick.map(text => <button type="button" key={text} disabled={busy} onClick={() => onSend(text)}>{text}</button>)}</div>}
    {pending && <p className="small-note" role="status">{t('مش متأكدين إن الرسالة وصلت. ابعتها تاني ومش هتتكرر.')}</p>}
    {quote && <div className="chat-replying"><Quote row={quote} reader="shop" />{!pending && <button type="button" className="link-button" disabled={busy} onClick={onUnquote}>{t('إلغاء الرد')}</button>}</div>}
    <div className="chat-input" data-photo={onPhoto ? true : undefined}>{onPhoto && <label className="chat-photo" aria-disabled={busy || pending || undefined}><span className="visually-hidden">{t('ابعت صورة')}</span><Icon name="picture" /><input type="file" accept="image/*" disabled={busy || pending} onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) onPhoto(file); }} /></label>}<label className="visually-hidden" htmlFor="chat-draft">{label ? t(label) : t('رسالتك')}</label>
      <textarea id="chat-draft" rows={2} maxLength={1000} placeholder={t('اكتب رسالتك…')} value={draft} disabled={busy || pending} onChange={event => setDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} />
      <button className="primary" disabled={busy || (!pending && !plain(draft))}>{pending ? t('ابعت نفس الرسالة تاني') : t('إرسال')}</button></div>
    {note && <p className="small-note">{t(note)}</p>}
    {children}
  </form>;
}
