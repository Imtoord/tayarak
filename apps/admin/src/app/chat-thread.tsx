'use client';
import { useI18n, useT } from '../l10n/provider';
import { type FormEvent, type ReactNode } from 'react';
import { author, type ChatMessage, type Reader, side, splitCairo } from './chat.mjs';
import { plain } from './support.mjs';

/** The messages of one conversation, oldest first, with a day heading when the day changes. */
export function ChatMessages({ items, reader, peerRead = 0, reportedIds = [], action }: { items: ChatMessage[]; reader: Reader; peerRead?: number; reportedIds?: string[]; action?: (row: ChatMessage) => ReactNode }) {
  const { t, date: format, locale } = useI18n();
  let day = '';
  return <ol className="chat-log" data-reader={reader} aria-label={t('الرسايل')}>{items.flatMap(row => {
    const [date, time] = locale === 'en' ? [format(row.createdAt, 'date'), format(row.createdAt, 'time')] : splitCairo(row.createdAtCairo), out: ReactNode[] = [];
    if (date && date !== day) { day = date; out.push(<li key={`day-${row.id}`} className="chat-day" aria-hidden="true"><span>{date}</span></li>); }
    const where = side(row, reader), read = reader === 'shop' && row.mine && row.sequence <= peerRead;
    out.push(<li key={row.id} className="chat-bubble" data-side={where} data-reported={reportedIds.includes(row.id) || undefined}>
      {(where !== 'end' || reader === 'staff') && <strong>{t(author(row, reader))}</strong>}
      <p>{row.body}</p>
      <footer><time dateTime={row.createdAt}>{time || row.createdAtCairo}</time>{reader === 'shop' && row.mine && <span className="chat-tick" data-read={read || undefined}>{read ? t('اتقرت ✓✓') : t('اتبعتت ✓')}</span>}{action?.(row)}</footer>
    </li>);
    return out;
  })}</ol>;
}

/** The box to write in. An unconfirmed send keeps its text and key until it is confirmed. */
export function ChatComposer({ draft, setDraft, busy, pending, onSend, label, quick = [], note, children }: { draft: string; setDraft: (value: string) => void; busy: boolean; pending: boolean; onSend: (text: string) => void; label?: string; quick?: string[]; note?: string; children?: ReactNode }) {
  const t = useT();
  const submit = (event: FormEvent) => { event.preventDefault(); const value = plain(draft); if (value) onSend(value); };
  return <form className="chat-composer" onSubmit={submit}>
    {!pending && !draft && quick.length > 0 && <div className="chat-quick" role="group" aria-label={t('ردود جاهزة')}>{quick.map(text => <button type="button" key={text} disabled={busy} onClick={() => onSend(text)}>{text}</button>)}</div>}
    {pending && <p className="small-note" role="status">{t('مش متأكدين إن الرسالة وصلت. ابعتها تاني ومش هتتكرر.')}</p>}
    <div className="chat-input"><label className="visually-hidden" htmlFor="chat-draft">{label ? t(label) : t('رسالتك')}</label>
      <textarea id="chat-draft" rows={2} maxLength={1000} placeholder={t('اكتب رسالتك…')} value={draft} disabled={busy || pending} onChange={event => setDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} />
      <button className="primary" disabled={busy || (!pending && !plain(draft))}>{pending ? t('ابعت نفس الرسالة تاني') : t('إرسال')}</button></div>
    {note && <p className="small-note">{t(note)}</p>}
    {children}
  </form>;
}
