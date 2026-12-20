'use client';
import { useT } from '../../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import RecoveryStatus from '../../recovery-status';
import { type RecoveryPage, type ReturnCase, sandboxList } from '../../recovery.mjs';
import ReturnCaseCard from '../../return-case';
import SessionGate from '../../session-gate';
import LiveReturns from '../../live-returns';
import { Empty, Icon, PageHead, Segments, Skeleton, TopBar } from '../../ui';
import { readCases, useRecovery } from '../../use-recovery';
import type { WebSession } from '../../web-session.mjs';

type View = 'MINE' | 'OTHERS' | 'CLOSED';
function Returns({ session, expired }: { session: WebSession; expired: () => void }) {
  const t = useT();
  const desk = useRecovery(session, expired), { read } = desk;
  const [view, setView] = useState<View>('MINE'), [open, setOpen] = useState<RecoveryPage<ReturnCase> | null>(null), [closed, setClosed] = useState<RecoveryPage<ReturnCase> | null>(null), [sandboxOff, setSandboxOff] = useState(false);
  const load = useCallback(async (next: View, before?: string | null) => {
    const kind = next === 'CLOSED' ? 'CLOSED' : 'OPEN', set = kind === 'CLOSED' ? setClosed : setOpen;
    if (!before) set(null);
    // B7: the synthetic return desk may be off; real-order returns (LiveReturns below) still work.
    const result = await sandboxList(() => readCases(session, 'merchant/return-cases', kind, before));
    setSandboxOff(!result); if (!result) return;
    set(old => before && old ? { ...result, items: [...old.items, ...result.items] } : result);
  }, [session]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(() => load('MINE')); }, [load]);
  // Design v5 (picture 8): what waits for the shop's own answer first, then what waits for somebody else, then the closed ones.
  const mine = open?.items.filter(row => row.actions.length > 0) ?? [], others = open?.items.filter(row => !row.actions.length) ?? [];
  const page = view === 'CLOSED' ? closed : open, shown = view === 'MINE' ? mine : view === 'OTHERS' ? others : closed?.items ?? [];
  return <><TopBar><button className="icon-button" disabled={desk.busy} aria-label={t('تحديث')} onClick={() => read(() => load(view))}><Icon name="refresh" /></button></TopBar>
    <PageHead title={t('البضاعة الراجعة لفروعك')}>{t('سجّل اللي استلمته فعلًا. المندوب والعميل ليهم تأكيد مستقل، ومحدش بيقفل خطوة حد تاني.')}</PageHead>
    <div className="filter-row"><Segments<View> label={t('عرض المرتجعات')} value={view} disabled={desk.busy} options={[{ value: 'MINE', label: mine.length ? t('محتاجة ردك ({count})', { count: mine.length }) : t('محتاجة ردك') }, { value: 'OTHERS', label: others.length ? t('مستنية حد تاني ({count})', { count: others.length }) : t('مستنية حد تاني') }, { value: 'CLOSED', label: t('مقفولة') }]} onChange={next => { setView(next); if (next === 'CLOSED' ? !closed : !open) read(() => load(next)); }} /></div>
    <RecoveryStatus {...desk} />
    {sandboxOff && <p className="info-note">{t('مرتجعات الطلبات التجريبية مش شغالة هنا. مرتجعات الطلبات الحقيقية تحت.')}</p>}
    {!page && desk.busy && <Skeleton />}
    {page && !shown.length && <Empty title={view === 'MINE' ? t('مفيش مرتجعات مستنية ردك') : view === 'OTHERS' ? t('مفيش مرتجعات مستنية') : t('مفيش مرتجعات مقفولة')}>{view === 'MINE' ? t('أول ما مندوب يرجع بضاعة أو عميل يبلّغ عن مشكلة هتظهر هنا.') : undefined}</Empty>}
    <div className="returns-grid">{shown.map(row => <ReturnCaseCard key={`${row.id}:${row.version}`} row={row} hot={view === 'MINE'} busy={desk.busy} locked={desk.uncertain} onStep={(item, step) => desk.send(`merchant/return-cases/${item.id}/events`, { expectedVersion: item.version, ...step, confirm: true }, t('الخطوة اتسجلت في سجل المرتجع.'), () => load(view))} />)}</div>
    {page?.nextBefore && <button disabled={desk.busy} onClick={() => read(() => load(view, page.nextBefore))}>{t('مرتجعات أقدم')}</button>}
    <LiveReturns session={session} expired={expired} audience="MERCHANT" /></>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('مرتجعات الفروع')} roles={['MERCHANT']}>{(session, expired) => <Returns session={session} expired={expired} />}</SessionGate>; }
