'use client';
import { useI18n, useT } from '../l10n/provider';
import { type FormEvent, type ReactNode } from 'react';
import { PrivatePhoto } from './private-photo';
import type { WebSession } from './web-session.mjs';
import { author, type ChatMessage, type Reader, side, splitCairo } from './chat.mjs';
import { plain } from './support.mjs';
import { Icon } from './ui';

/**
 * The messages of one conversation, oldest first, with a day heading when the day changes. A picture is read with the
 * session from `path`, the conversation's own address.
 */
export function ChatMessages({ session, path, items, reader, peerRead = 0, reportedIds = [], action }: { session: WebSession; path: string; items: ChatMessage[]; reader: Reader; peerRead?: number; reportedIds?: string[]; action?: (row: ChatMessage) => ReactNode }) {
  const { t, date: format, locale } = useI18n();
  let day = '';
  return <ol className="chat-log" data-reader={reader} aria-label={t('الرسايل')}>{items.flatMap(row => {
    const [date, time] = locale === 'en' ? [format(row.createdAt, 'date'), format(row.createdAt, 'time')] : splitCairo(row.createdAtCairo), out: ReactNode[] = [];
    if (date && date !== day) { day = date; out.push(<li key={`day-${row.id}`} className="chat-day" aria-hidden="true"><span>{date}</span></li>); }
    const where = side(row, reader), read = reader === 'shop' && row.mine && row.sequence <= peerRead;
    out.push(<li key={row.id} className="chat-bubble" data-side={where} data-reported={reportedIds.includes(row.id) || undefined}>
      {(where !== 'end' || reader === 'staff') && <strong>{t(author(row, reader))}</strong>}
      {row.photo ? <PrivatePhoto session={session} path={`${path}/photos/${encodeURIComponent(row.id)}`} label={t('صورة في المحادثة')} size={180} /> : <p>{row.body}</p>}
      <footer><time dateTime={row.createdAt}>{time || row.createdAtCairo}</time>{reader === 'shop' && row.mine && <span className="chat-tick" data-read={read || undefined}>{read ? t('اتقرت ✓✓') : t('اتبعتت ✓')}</span>}{action?.(row)}</footer>
    </li>);
    return out;
  })}</ol>;
}

/** The box to write in. An unconfirmed send keeps its text and key until it is confirmed. */
export function ChatComposer({ draft, setDraft, busy, pending, onSend, onPhoto, label, quick = [], note, children }: { onPhoto?: (file: File) => void; draft: string; setDraft: (value: string) => void; busy: boolean; pending: boolean; onSend: (text: string) => void; label?: string; quick?: string[]; note?: string; children?: ReactNode }) {
  const t = useT();
  const submit = (event: FormEvent) => { event.preventDefault(); const value = plain(draft); if (value) onSend(value); };
  return <form className="chat-composer" onSubmit={submit}>
    {!pending && !draft && quick.length > 0 && <div className="chat-quick" role="group" aria-label={t('ردود جاهزة')}>{quick.map(text => <button type="button" key={text} disabled={busy} onClick={() => onSend(text)}>{text}</button>)}</div>}
    {pending && <p className="small-note" role="status">{t('مش متأكدين إن الرسالة وصلت. ابعتها تاني ومش هتتكرر.')}</p>}
    <div className="chat-input" data-photo={onPhoto ? true : undefined}>{onPhoto && <label className="chat-photo" aria-disabled={busy || pending || undefined}><span className="visually-hidden">{t('ابعت صورة')}</span><Icon name="picture" /><input type="file" accept="image/*" disabled={busy || pending} onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) onPhoto(file); }} /></label>}<label className="visually-hidden" htmlFor="chat-draft">{label ? t(label) : t('رسالتك')}</label>
      <textarea id="chat-draft" rows={2} maxLength={1000} placeholder={t('اكتب رسالتك…')} value={draft} disabled={busy || pending} onChange={event => setDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} />
      <button className="primary" disabled={busy || (!pending && !plain(draft))}>{pending ? t('ابعت نفس الرسالة تاني') : t('إرسال')}</button></div>
    {note && <p className="small-note">{t(note)}</p>}
    {children}
  </form>;
}
