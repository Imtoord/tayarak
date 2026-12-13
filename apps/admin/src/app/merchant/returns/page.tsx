'use client';
import { useT } from '../../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import RecoveryStatus from '../../recovery-status';
import { type RecoveryPage, type ReturnCase, sandboxList } from '../../recovery.mjs';
import ReturnCaseCard from '../../return-case';
import SessionGate from '../../session-gate';
import LiveReturns from '../../live-returns';
import { Empty, Icon, PageHead, Segments, Skeleton } from '../../ui';
import { readCases, useRecovery } from '../../use-recovery';
import type { WebSession } from '../../web-session.mjs';

type View = 'OPEN' | 'CLOSED';
function Returns({ session, expired }: { session: WebSession; expired: () => void }) {
  const t = useT();
  const desk = useRecovery(session, expired), { read } = desk;
  const [view, setView] = useState<View>('OPEN'), [page, setPage] = useState<RecoveryPage<ReturnCase> | null>(null), [sandboxOff, setSandboxOff] = useState(false);
  const load = useCallback(async (next: View, before?: string | null) => {
    if (!before) setPage(null);
    // B7: the synthetic return desk may be off; real-order returns (LiveReturns below) still work.
    const result = await sandboxList(() => readCases(session, 'merchant/return-cases', next, before));
    setSandboxOff(!result); if (!result) return;
    setPage(old => before && old ? { ...result, items: [...old.items, ...result.items] } : result);
  }, [session]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(() => load('OPEN')); }, [load]);
  return <><PageHead title={t('البضاعة الراجعة لفروعك')} actions={<button disabled={desk.busy} onClick={() => read(() => load(view))}><Icon name="refresh" /><span className="label">{t('تحديث')}</span></button>}>{t('سجّل اللي استلمته فعلًا. المندوب والعميل ليهم تأكيد مستقل، ومحدش بيقفل خطوة حد تاني.')}</PageHead>
    <Segments<View> label={t('عرض المرتجعات')} value={view} disabled={desk.busy} options={[{ value: 'OPEN', label: t('محتاجة متابعة') }, { value: 'CLOSED', label: t('مقفولة') }]} onChange={next => { setView(next); read(() => load(next)); }} />
    <RecoveryStatus {...desk} />
    {sandboxOff && <p className="info-note">{t('مرتجعات الطلبات التجريبية مش شغالة هنا. مرتجعات الطلبات الحقيقية تحت.')}</p>}
    {!page && desk.busy && <Skeleton />}
    {page && !page.items.length && <Empty title={view === 'OPEN' ? t('مفيش مرتجعات مستنية') : t('مفيش مرتجعات مقفولة')}>{view === 'OPEN' ? t('أول ما مندوب يرجع بضاعة أو عميل يبلّغ عن مشكلة هتظهر هنا.') : undefined}</Empty>}
    <div className="case-grid">{page?.items.map(row => <ReturnCaseCard key={`${row.id}:${row.version}`} row={row} busy={desk.busy} locked={desk.uncertain} onStep={(item, step) => desk.send(`merchant/return-cases/${item.id}/events`, { expectedVersion: item.version, ...step, confirm: true }, t('الخطوة اتسجلت في سجل المرتجع.'), () => load(view))} />)}</div>
    {page?.nextBefore && <button disabled={desk.busy} onClick={() => read(() => load(view, page.nextBefore))}>{t('مرتجعات أقدم')}</button>}
    <LiveReturns session={session} expired={expired} audience="MERCHANT" /></>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('مرتجعات الفروع')} roles={['MERCHANT']}>{(session, expired) => <Returns session={session} expired={expired} />}</SessionGate>; }
