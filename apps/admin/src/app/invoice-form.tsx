'use client';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { useI18n } from '../l10n/provider';
import { closedReason, parseHistory } from './chat.mjs';
import { accepted } from './management.mjs';
import { draftOf, draftTotal, type DraftLine, emptyLine, type Invoice, invoiceBody, lineTotal } from './pharmacy-invoice.mjs';
import { usePrivatePicture } from './private-photo';
import RecoveryStatus from './recovery-status';
import { Icon, PageHead } from './ui';
import { useRecovery } from './use-recovery';
import { ApiError, type WebSession } from './web-session.mjs';

/** Where a new invoice goes. `from`: the lines to start with; `correct`: it takes the place of `from`, which is cancelled. */
export type InvoiceDraft = { conversationId: string; customerName: string | null; from: Invoice | null; correct: boolean };

/** The customer's pictures in this conversation, one at a time, to read while writing: bigger, smaller and turned. */
function Prescription({ session, conversationId, onClosed }: { session: WebSession; conversationId: string; onClosed: (why: string) => void }) {
  const { t } = useI18n(), path = `pharmacy-chats/${encodeURIComponent(conversationId)}/chat`;
  const [photos, setPhotos] = useState<string[] | null>(null), [at, setAt] = useState(0), [before, setBefore] = useState<number | null>(null), [problem, setProblem] = useState('');
  const [zoom, setZoom] = useState(0), [turn, setTurn] = useState(0);
  const load = useCallback(async (older?: number) => {
    try {
      const page = parseHistory(await session.request(`${path}${older ? `?before=${older}` : ''}`)), found = page.items.filter(row => row.photo && row.senderRole === 'CUSTOMER').map(row => row.id).reverse();
      // Newest first: the picture the customer sent last is the one being answered.
      setPhotos(old => older && old ? [...old, ...found] : found); setBefore(page.nextBefore); setProblem(''); onClosed(page.closed ? closedReason(page) : '');
    } catch (e) { setProblem(e instanceof ApiError ? e.message : t('تعذّر الاتصال.')); }
  }, [session, path, onClosed, t]);
  useEffect(() => { void load(); }, [load]);
  const id = photos?.[at] ?? '', { url, failed } = usePrivatePicture(session, id && `${path}/photos/${encodeURIComponent(id)}`);
  const show = (index: number) => { setAt(index); setZoom(0); setTurn(0); };
  return <section className="panel prescription" aria-label={t('صورة الروشتة')}>
    <header className="button-row"><h2>{t('صورة الروشتة')}</h2>{url && <span className="prescription-tools">
      <button type="button" className="icon-button" disabled={zoom === 0} aria-label={t('صغّر الصورة')} onClick={() => setZoom(z => z - 1)}>−</button>
      <button type="button" className="icon-button" disabled={zoom === 3} aria-label={t('كبّر الصورة')} onClick={() => setZoom(z => z + 1)}><Icon name="plus" /></button>
      <button type="button" className="icon-button" aria-label={t('لف الصورة')} onClick={() => setTurn(n => (n + 1) % 4)}><Icon name="refresh" /></button></span>}</header>
    {problem && <p role="alert" className="portal-error">{t(problem)}</p>}
    {photos && !id && <p className="small-note">{t('العميل ما بعتش صورة في الرسايل دي.')}</p>}
    {id && (url
      // eslint-disable-next-line @next/next/no-img-element
      ? <div className="prescription-box" tabIndex={0} role="group" aria-label={t('الصورة، حرّكها لما تكبر')}><img src={url} alt={t('الروشتة اللي العميل بعتها')} data-zoom={zoom} data-turn={turn} /></div>
      : <p className="small-note">{failed ? t('الصورة مش متاحة.') : t('جاري التحميل…')}</p>)}
    {photos && (photos.length > 1 || before) && <div className="button-row">
      <button type="button" disabled={at === 0} onClick={() => show(at - 1)}>{t('الصورة الأحدث')}</button>
      {photos.length > 0 && <span className="small-note">{t('{at} من {total}', { at: at + 1, total: photos.length })}</span>}
      {at < photos.length - 1 || !before ? <button type="button" disabled={at >= photos.length - 1} onClick={() => show(at + 1)}>{t('الصورة الأقدم')}</button> : <button type="button" onClick={() => void load(before)}>{t('هات صور أقدم')}</button>}</div>}
    <p className="small-note">{t('مش واضحة؟ ارجع للمحادثة واسأل العميل.')}</p>
  </section>;
}

/** «فاتورة جديدة»: the prescription on one side and what it comes to on the other (docs/production/PHARMACY_INVOICES.md). */
export default function InvoiceForm({ session, expired, draft, onSent, onBack }: { session: WebSession; expired: () => void; draft: InvoiceDraft; onSent: () => void; onBack: () => void }) {
  const { t, money } = useI18n(), desk = useRecovery(session, expired, accepted), locked = desk.busy || desk.uncertain;
  const [lines, setLines] = useState<DraftLine[]>(() => draft.from && !draft.from.detailsDeleted ? draftOf(draft.from) : [emptyLine()]), [note, setNote] = useState(draft.from?.note ?? ''), [sure, setSure] = useState(false), [problem, setProblem] = useState(''), [closed, setClosed] = useState('');
  const change = (index: number, next: Partial<DraftLine>) => { setProblem(''); setSure(false); setLines(old => old.map((line, i) => i === index ? { ...line, ...next } : line)); };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const { body, problem: wrong } = invoiceBody(lines, note, sure);
    if (!body) { setProblem(wrong ?? ''); return; }
    setProblem('');
    desk.send(`pharmacy-chats/${encodeURIComponent(draft.conversationId)}/invoices`, { ...body, ...(draft.correct && draft.from ? { replacesId: draft.from.id } : {}) }, t('الفاتورة اتبعتت للعميل.'), { done: onSent });
  };
  const who = draft.customerName ?? t('عميل');
  return <><button type="button" className="invoice-back" disabled={locked} onClick={onBack}>{t('رجوع من غير ما تبعت')}</button>
    <PageHead title={draft.correct && draft.from ? t('تعديل فاتورة {number}', { number: draft.from.number }) : t('فاتورة جديدة • {name}', { name: who })}>{draft.correct ? t('الفاتورة القديمة هتتلغي، والعميل هيوصله رقم جديد.') : undefined}</PageHead>
    <RecoveryStatus {...desk} />
    {closed && <p className="info-note" role="status">{t(closed)}</p>}
    <div className="invoice-desk"><Prescription session={session} conversationId={draft.conversationId} onClosed={setClosed} />
      <form className="panel invoice-form" noValidate onSubmit={submit}><h2>{t('الأدوية')}</h2>
        <div className="invoice-rows">{lines.map((line, i) => { const total = lineTotal(line), row = { n: i + 1 }; return <div key={i} className="invoice-row" role="group" aria-label={t('دوا رقم {n}', row)}>
          <label className="invoice-name"><span>{t('اسم الدوا')}</span><input value={line.name} maxLength={120} disabled={locked} autoComplete="off" dir="auto" onChange={event => change(i, { name: event.target.value })} /></label>
          {line.unavailable ? <p className="invoice-none">{t('مش متوفر، ومش محسوب')}</p> : <>
            <label className="invoice-qty"><span>{t('الكمية')}</span><input value={line.qty} inputMode="numeric" maxLength={3} disabled={locked} autoComplete="off" onChange={event => change(i, { qty: event.target.value })} /></label>
            <label className="invoice-price"><span>{t('سعر الواحدة')}</span><input value={line.price} inputMode="decimal" maxLength={10} disabled={locked} autoComplete="off" placeholder={t('جنيه')} onChange={event => change(i, { price: event.target.value })} /></label>
            <p className="invoice-sum"><span className="visually-hidden">{t('المجموع')}: </span><bdi>{total === null ? '—' : money(total)}</bdi></p></>}
          <div className="invoice-flags">
            {!line.unavailable && <button type="button" className="chip" aria-pressed={line.substitute} disabled={locked} onClick={() => change(i, { substitute: !line.substitute })}>{t('بديل')}</button>}
            <button type="button" className="chip" aria-pressed={line.unavailable} disabled={locked} onClick={() => change(i, { unavailable: !line.unavailable, substitute: false })}>{t('مش متوفر')}</button>
            {lines.length > 1 && <button type="button" className="link-button" disabled={locked} aria-label={t('امسح دوا رقم {n}', row)} onClick={() => { setSure(false); setLines(old => old.filter((_, other) => other !== i)); }}>{t('امسح')}</button>}</div>
        </div>; })}</div>
        <button type="button" className="outline invoice-add" disabled={locked || lines.length >= 30} onClick={() => { setSure(false); setLines(old => [...old, emptyLine()]); }}><Icon name="plus" />{t('دوا تاني')}</button>
        <label>{t('ملاحظة للعميل (اختياري)')}<textarea rows={2} maxLength={300} value={note} disabled={locked} onChange={event => setNote(event.target.value)} /></label>
        <p className="case-total"><span>{t('ثمن الأدوية')} <small>{t('التوصيل بيتحسب عند العميل')}</small></span><bdi>{money(draftTotal(lines))}</bdi></p>
        <label className="check"><input type="checkbox" checked={sure} disabled={locked} onChange={event => { setSure(event.target.checked); setProblem(''); }} />{t('راجعت الروشتة، ومفيش أدوية جدول أو أدوية ممنوع بيعها عن طريق التطبيق.')}</label>
        {problem && <p role="alert" className="portal-error">{t(problem)}</p>}
        <button className="primary" disabled={locked || !!closed}>{t('ابعت الفاتورة')}</button>
      </form></div></>;
}
