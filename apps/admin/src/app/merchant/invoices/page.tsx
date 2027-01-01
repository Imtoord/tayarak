'use client';
import { useCallback, useEffect, useState } from 'react';
import { useI18n, useT } from '../../../l10n/provider';
import { msg } from '../../../l10n/text.mjs';
import { AskForm, useAsk } from '../../inline-ask';
import InvoiceForm, { type InvoiceDraft } from '../../invoice-form';
import { InvoiceDetails } from '../../invoice-view';
import { accepted } from '../../management.mjs';
import { type Invoice, type Invoices, parseInvoices } from '../../pharmacy-invoice.mjs';
import RecoveryStatus from '../../recovery-status';
import SessionGate from '../../session-gate';
import { Empty, PageHead, Refresh, Segments, Skeleton } from '../../ui';
import { useRecovery } from '../../use-recovery';
import type { WebSession } from '../../web-session.mjs';

type Filter = 'SENT' | 'ORDERED' | 'CANCELLED' | 'ALL';

/** «فواتير الروشتات»: every invoice this pharmacy sent, what waits for its customer first (docs/production/PHARMACY_INVOICES.md). */
function PharmacyInvoices({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, date } = useI18n(), desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain, asking = useAsk();
  const [filter, setFilter] = useState<Filter>('SENT'), [data, setData] = useState<Invoices | null>(null), [draft, setDraft] = useState<InvoiceDraft | null>(null);
  const load = useCallback(async (before?: string) => {
    const query = [filter !== 'ALL' && `status=${filter}`, before && `before=${encodeURIComponent(before)}`].filter(Boolean).join('&');
    const page = parseInvoices(await session.request(`pharmacy-invoices${query ? `?${query}` : ''}`));
    setData(old => before && old ? { ...page, items: [...old.items, ...page.items] } : page);
  }, [session, filter]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setData(null); read(() => load()); }, [load]);
  const write = (row: Invoice, correct: boolean) => setDraft({ conversationId: row.conversationId, customerName: row.customerName, from: row, correct });
  const cancel = (row: Invoice) => asking.open({ id: row.id, danger: true, label: t('نلغي فاتورة {number}؟ العميل مش هيقدر يطلبها، وهتوصله رسالة.', { number: row.number }), submit: t('الغيها'),
    send: () => desk.send(`pharmacy-invoices/${encodeURIComponent(row.id)}/cancel`, { expectedVersion: row.version }, t('الفاتورة اتلغت، والعميل اتبلّغ.'), () => load()) });
  if (draft) return <InvoiceForm session={session} expired={expired} draft={draft} onBack={() => setDraft(null)} onSent={() => { setDraft(null); read(() => load()); }} />;
  return <><Refresh busy={desk.busy} onClick={() => read(() => load())} />
    <PageHead title={t('فواتير الروشتات')} more={t('كل فاتورة بيفتحها صاحبها بس، وبتتطلب مرة واحدة. لو فيها غلط، عدّلها قبل ما العميل يطلبها.')}>{data ? t('مستنية العملاء: {count}', { count: data.waiting }) : undefined}</PageHead>
    <div className="filter-row"><Segments<Filter> label={t('عرض الفواتير')} value={filter} disabled={desk.busy} onChange={setFilter} options={[{ value: 'SENT', label: t('مستنية العميل') }, { value: 'ORDERED', label: t('اتطلبت') }, { value: 'CANCELLED', label: t('ملغية') }, { value: 'ALL', label: t('الكل') }]} /></div>
    <RecoveryStatus {...desk} />
    {!data && desk.busy && <Skeleton />}
    {data && !data.items.length && <Empty icon="ledger" title={t('مفيش فواتير هنا')}>{filter === 'SENT' ? t('افتح محادثة عميل من «رسايل العملاء» واضغط «اعمل فاتورة».') : undefined}</Empty>}
    {!!data?.items.length && <section className="case-grid" aria-label={t('فواتير الروشتات')}>{data.items.map(row => <article className="case-card" key={row.id}>
      <header><h2>{row.customerName ?? t('عميل')}</h2><time className="small-note" dateTime={row.createdAt}>{date(row.createdAt)}</time></header>
      <InvoiceDetails invoice={row} />
      <div className="button-row">{row.state === 'WAITING' ? <><button disabled={locked} onClick={() => write(row, true)}>{t('عدّلها')}</button><button className="danger" disabled={locked} onClick={() => cancel(row)}>{t('إلغاء الفاتورة')}</button></>
        : !row.detailsDeleted && <button disabled={locked} onClick={() => write(row, false)}>{t('فاتورة جديدة زيها')}</button>}</div>
      <AskForm asking={asking} id={row.id} busy={desk.busy} /></article>)}</section>}
    {data?.nextBefore && <button disabled={locked} onClick={() => read(() => load(data.nextBefore!))}>{t('فواتير أقدم')}</button>}
  </>;
}

export default function Page() {
  const t = useT();
  return <SessionGate title={t(msg('فواتير الروشتات'))} roles={['MERCHANT']}>{(session, expired) => <PharmacyInvoices session={session} expired={expired} />}</SessionGate>;
}
