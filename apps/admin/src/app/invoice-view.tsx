'use client';
import { useEffect, useState } from 'react';
import { useI18n } from '../l10n/provider';
import { type Invoice, invoiceStates, parseInvoice } from './pharmacy-invoice.mjs';
import { Badge } from './ui';
import type { WebSession } from './web-session.mjs';

/** The medicines of one invoice, with what each came to. */
export function InvoiceLines({ invoice }: { invoice: Invoice }) {
  const { t, money } = useI18n();
  if (invoice.detailsDeleted) return <p className="small-note">{t('أسماء الأدوية اتمسحت بعد انتهاء مدة حفظها.')}</p>;
  return <ul className="order-items invoice-lines">{invoice.lines.map((line, i) => <li key={i} data-unavailable={line.unavailable || undefined}>
    <span>{!line.unavailable && <b>{line.qty}×</b>} <bdi>{line.name}</bdi>{line.substitute && <> <Badge tone="info">{t('بديل')}</Badge></>}</span>
    {line.unavailable ? <span className="small-note">{t('مش متوفر')}</span> : <bdi className="line-price">{money(line.totalPiasters)}</bdi>}</li>)}</ul>;
}

/** An invoice as the pharmacy reads it: in the conversation and in «فواتير الروشتات». */
export function InvoiceDetails({ invoice }: { invoice: Invoice }) {
  const { t, money } = useI18n(), state = invoiceStates[invoice.state];
  return <div className="invoice" aria-label={t('فاتورة رقم {number}', { number: invoice.number })} role="group">
    <p className="invoice-head"><strong><bdi dir="ltr">{invoice.number}</bdi></strong><Badge tone={state.tone}>{t(state.label)}</Badge></p>
    <InvoiceLines invoice={invoice} />
    <p className="case-total"><span>{t('ثمن الأدوية')}</span><bdi>{money(invoice.totalPiasters)}</bdi></p>
    {invoice.note && <p className="small-note">{t('ملاحظة للعميل: {note}', { note: invoice.note })}</p>}
    {invoice.replacedByNumber && <p className="small-note">{t('بدالها فاتورة رقم {number}', { number: invoice.replacedByNumber })}</p>}
  </div>;
}

/** What to prepare for an ordered invoice. The order itself holds only its number, so the medicines are asked for here. */
export function OrderedInvoice({ session, id, number }: { session: WebSession; id: string; number: string }) {
  const { t } = useI18n();
  const [invoice, setInvoice] = useState<Invoice | null>(null), [failed, setFailed] = useState(false), [again, setAgain] = useState(0);
  useEffect(() => {
    let alive = true;
    setFailed(false);
    session.request(`pharmacy-invoices/${encodeURIComponent(id)}`).then(row => { if (alive) setInvoice(parseInvoice(row)); }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [session, id, again]);
  return <div className="invoice" role="group" aria-label={t('فاتورة رقم {number}', { number })}>
    <p className="invoice-head"><strong><bdi dir="ltr">{number}</bdi></strong></p>
    {invoice ? <><InvoiceLines invoice={invoice} />{invoice.note && <p className="small-note">{t('ملاحظة للعميل: {note}', { note: invoice.note })}</p>}</>
      : failed ? <p className="small-note">{t('مقدرناش نجيب أدوية الفاتورة.')} <button className="link-button" onClick={() => setAgain(n => n + 1)}>{t('جرّب تاني')}</button></p> : <p className="small-note">{t('جاري التحميل…')}</p>}
  </div>;
}
