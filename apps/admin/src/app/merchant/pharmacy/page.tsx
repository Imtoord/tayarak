'use client';
import { useI18n, useT } from '../../../l10n/provider';
import { useCallback, useEffect, useRef, useState } from 'react';
import SessionGate from '../../session-gate';
import { Badge, Empty, Icon, PageHead, Skeleton } from '../../ui';
import { ApiError, type WebSession } from '../../web-session.mjs';

type Thread = { id: string; vendorId: string; updatedAt: string; customer?: { displayName: string }; messages: { body: string; createdAt: string; sequence: number }[] };
type Message = { id: string; sequence: number; body: string; kind: string; mine: boolean; createdAt: string; payload?: { totalPiasters?: number; code?: string } | null };
type Line = { name: string; qty: string; price: string };

const emptyLine = (): Line => ({ name: '', qty: '1', price: '' });
const piasters = (price: string) => { const value = Number(price.replace(',', '.')); return Number.isFinite(value) && value > 0 ? Math.round(value * 100) : null; };

/** The pharmacy writes the invoice in the customer's thread; the system issues the short code the customer types. */
function PharmacyInvoices({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, date } = useI18n();
  const [threads, setThreads] = useState<Thread[] | null>(null), [openId, setOpenId] = useState(''), [items, setItems] = useState<Message[]>([]);
  const [draft, setDraft] = useState(''), [lines, setLines] = useState<Line[]>([emptyLine()]), [needs, setNeeds] = useState(true), [script, setScript] = useState('');
  const [issued, setIssued] = useState<{ code: string; expiresAt: string; totalPiasters: number } | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const alive = useRef(true);
  const run = useCallback(async (action: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await action(); } catch (e) {
      if (!alive.current) return;
      setError(e instanceof ApiError ? (e.status === 401 ? '' : e.message) : t('تعذّر الاتصال.'));
      if (e instanceof ApiError && e.status === 401) expired();
    } finally { if (alive.current) setBusy(false); }
  }, [expired, t]);
  const loadThreads = useCallback(async () => { const page = await session.request<{ conversations: Thread[] }>('merchant/conversations'); setThreads(page.conversations); setOpenId(id => id || page.conversations[0]?.id || ''); }, [session]);
  const loadItems = useCallback(async (id: string) => { const page = await session.request<{ items: Message[] }>(`conversations/${encodeURIComponent(id)}/messages`); setItems(page.items); }, [session]);
  useEffect(() => { alive.current = true; void run(loadThreads); return () => { alive.current = false; }; }, [run, loadThreads]);
  useEffect(() => { if (openId) void run(() => loadItems(openId)); }, [openId, run, loadItems]);
  const thread = threads?.find(row => row.id === openId) ?? null;
  const total = lines.reduce((sum, line) => sum + (piasters(line.price) ?? 0) * Math.max(1, Number(line.qty) || 1), 0);
  const send = (text: string) => void run(async () => {
    await session.request(`conversations/${encodeURIComponent(openId)}/messages`, { method: 'POST', key: crypto.randomUUID(), body: { text } });
    setDraft(''); await loadItems(openId); await loadThreads();
  });
  const issue = () => void run(async () => {
    const items = lines.filter(line => line.name.trim() && piasters(line.price)).map(line => ({ name: line.name.trim(), qty: Math.max(1, Number(line.qty) || 1), unitPricePiasters: piasters(line.price)! }));
    const body = { items, needsPrescription: needs, ...(needs && script.trim() ? { prescriptionKey: script.trim() } : {}) };
    const result = await session.request<{ code: string; expiresAt: string; totalPiasters: number }>(`pharmacy/invoices/${encodeURIComponent(openId)}`, { method: 'POST', key: crypto.randomUUID(), body });
    setIssued(result); setLines([emptyLine()]); setScript(''); await loadItems(openId);
  });
  const ready = lines.some(line => line.name.trim() && piasters(line.price)) && (!needs || script.trim().length > 0);
  return <>
    <PageHead title={t('فواتير الصيدلية')} actions={<button disabled={busy} onClick={() => void run(async () => { await loadThreads(); if (openId) await loadItems(openId); })}><Icon name="refresh" />{t('تحديث')}</button>}>
      {t('اكتب الفاتورة في محادثة العميل، والنظام يطلع كود قصير يكتبه في سلته.')}
    </PageHead>
    {error && <p role="alert" className="portal-error">{t(error)}</p>}
    {!threads && busy && <Skeleton />}
    {threads && !threads.length && <Empty title={t('مفيش محادثات لسه')}>{t('المحادثات بتفتح لما العميل يكلم الصيدلية.')}</Empty>}
    {threads && threads.length > 0 && <div className="statement-layout">
      <section aria-label={t('المحادثات')} className="case-card">
        <h3>{t('المحادثات')}</h3>
        <ul className="plain-list">{threads.map(row => <li key={row.id}>
          <button aria-pressed={row.id === openId} onClick={() => { setOpenId(row.id); setIssued(null); }}>{row.customer?.displayName ?? t('عميل')}<span className="small-note"> • {date(row.updatedAt, 'dateTime')}</span></button>
        </li>)}</ul>
      </section>
      <section aria-label={t('الفاتورة')} className="case-card">
        {!thread && <p className="small-note">{t('اختار محادثة.')}</p>}
        {thread && <>
          <header><h3>{thread.customer?.displayName ?? t('عميل')}</h3></header>
          <ol className="chat-log" aria-label={t('الرسايل')}>{items.map(row => <li key={row.id} className="chat-bubble" data-side={row.mine ? 'start' : 'end'}>
            <p>{row.body}</p>{row.payload?.code && <p className="small-note">{t('كود {code}', { code: row.payload.code })}</p>}
            <footer><time dateTime={row.createdAt}>{date(row.createdAt, 'time')}</time></footer>
          </li>)}</ol>
          <form className="chat-composer" onSubmit={event => { event.preventDefault(); if (draft.trim()) send(draft.trim()); }}>
            <div className="chat-input"><label className="visually-hidden" htmlFor="pharmacy-draft">{t('رسالتك')}</label>
              <textarea id="pharmacy-draft" rows={2} maxLength={1000} placeholder={t('اكتب رسالتك…')} value={draft} disabled={busy} onChange={event => setDraft(event.target.value)} />
              <button className="primary" disabled={busy || !draft.trim()}>{t('إرسال')}</button></div>
          </form>
          <hr />
          <h3>{t('فاتورة جديدة')}</h3>
          {lines.map((line, index) => <div className="edit-form" key={index}>
            <label>{t('الصنف')}<input value={line.name} maxLength={200} autoComplete="off" onChange={event => setLines(rows => rows.map((row, i) => i === index ? { ...row, name: event.target.value } : row))} /></label>
            <label>{t('الكمية')}<input inputMode="numeric" value={line.qty} onChange={event => setLines(rows => rows.map((row, i) => i === index ? { ...row, qty: event.target.value } : row))} /></label>
            <label>{t('السعر للواحد بالجنيه')}<input inputMode="decimal" value={line.price} onChange={event => setLines(rows => rows.map((row, i) => i === index ? { ...row, price: event.target.value } : row))} /></label>
            {lines.length > 1 && <button type="button" className="link-button" onClick={() => setLines(rows => rows.filter((_, i) => i !== index))}>{t('شيل الصنف')}</button>}
          </div>)}
          <div className="button-row"><button type="button" disabled={busy} onClick={() => setLines(rows => [...rows, emptyLine()])}>{t('ضيف صنف')}</button></div>
          <label className="check-line"><input type="checkbox" checked={needs} onChange={event => setNeeds(event.target.checked)} />{t('الفاتورة محتاجة روشتة')}</label>
          {needs && <label>{t('رقم الروشتة أو صورتها')}<input value={script} maxLength={200} autoComplete="off" onChange={event => setScript(event.target.value)} /></label>}
          <p className="small-note">{t('الإجمالي {total} جنيه', { total: (total / 100).toFixed(2) })}</p>
          <div className="button-row"><button className="primary" disabled={busy || !ready} onClick={issue}>{t('ارسل الفاتورة')}</button></div>
          {issued && <p role="status"><Badge tone="success">{t('اتعملت')}</Badge> {t('الكود {code} للعميل، صالح لحد {to}.', { code: issued.code, to: date(issued.expiresAt, 'time') })}</p>}
        </>}
      </section>
    </div>}
  </>;
}

export default function Page() {
  const t = useT();
  return <SessionGate title={t('فواتير الصيدلية')} roles={['MERCHANT']}>{(session, expired) => <PharmacyInvoices session={session} expired={expired} />}</SessionGate>;
}
