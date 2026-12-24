'use client';
import { useI18n, useT } from '../../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import { accepted } from '../../management.mjs';
import { flows, orderCode, parsePayments, type Payment, paymentStep } from '../../payments.mjs';
import RecoveryStatus from '../../recovery-status';
import RegionScope from '../../region-scope';
import SessionGate from '../../session-gate';
import { Badge, Empty, PageHead, Refresh, Segments, Skeleton } from '../../ui';
import { useRecovery } from '../../use-recovery';
import DemoOff from '../../demo-off';
import { serviceOff, type WebSession } from '../../web-session.mjs';

function Card({ row, locked, simulated, onReceive, onConfirm, onReject }: { row: Payment; locked: boolean; simulated: boolean; onReceive: () => void; onConfirm: () => void; onReject: () => void }) {
  const { t, money, date } = useI18n();
  const [agreed, setAgreed] = useState(false), step = paymentStep(row);
  return <article className="case-card"><header><div><h3>{t(flows[row.flow][0])}</h3><p>{row.shop}</p></div><Badge tone={step.tone}>{t(step.label)}</Badge></header>
    <p className="case-total"><span>{t('قيمة البضاعة')}</span><bdi>{money(row.amountPiasters)}</bdi></p><p>{t('سجّلها {name}', { name: row.paidBy })} • {t('طلب')} <bdi dir="ltr">{orderCode(row.orderId)}</bdi> • <time dateTime={row.createdAt}>{date(row.createdAt)}</time></p>
    {(row.canAcknowledge || row.canConfirm) && <><label className="check"><input type="checkbox" checked={agreed} onChange={event => setAgreed(event.target.checked)} />{row.canAcknowledge ? t('راجعت إن المبلغ وصل لحساب طيارك التجريبي.') : t('راجعت المبلغ والطرفين.')}</label>
      <div className="button-row">{row.canAcknowledge ? <button className="primary" disabled={locked || !agreed} onClick={onReceive}>{t('تسجيل الاستلام')}</button> : <button className="primary" disabled={locked || !agreed || !simulated} onClick={onConfirm}>{t('تأكيد الدفعة')}</button>}<button className="danger" disabled={locked} onClick={onReject}>{t('رفض الدفعة')}</button></div></>}</article>;
}
function Payments({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const t = useT();
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [page, setPage] = useState<ReturnType<typeof parsePayments> | null>(null), [view, setView] = useState<'MINE' | 'ALL'>('MINE');
  const load = useCallback(async (before?: string) => {
    if (!before) setPage(null);
    const next = parsePayments(await session.request(`finance/claims?regionId=${encodeURIComponent(region)}${before ? `&before=${encodeURIComponent(before)}` : ''}`));
    setPage(old => before && old ? { ...next, items: [...old.items, ...next.items] } : next);
  }, [session, region]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(() => load()); }, [load]);
  const off = !page && desk.error === serviceOff;
  const mine = page?.items.filter(row => row.canConfirm || row.canAcknowledge) ?? [], shown = view === 'MINE' ? mine : page?.items ?? [], step = (row: Payment, path: string, body: Record<string, unknown>, done: string) => desk.send(`finance/claims/${row.id}/${path}`, { expectedVersion: row.version, ...body }, done, () => load());
  return <><Refresh busy={desk.busy} onClick={() => read(() => load())} />
    <PageHead title={t('فلوس البضاعة المستنية تأكيد')} more={t('المحل مش بيسلّم البضاعة للمندوب قبل التأكيد. رسوم التوصيل والعمولة ليهم صفحة تانية.')}>{t('اللي دفع بيسجّل، واللي استلم بيأكد، وبعدهم مراجع تالت.')}</PageHead>
    {page && !page.simulatedProvider && <p className="portal-error">{t('شركة الدفع التجريبية مقفولة، فالتأكيد مش متاح دلوقتي.')}</p>}{page?.simulatedProvider && <p className="info-note">{t('شركة الدفع هنا تجريبية. التأكيد بيتسجل في النظام بس، ومفيش فلوس بتتحرك.')}</p>}
    {off ? <DemoOff /> : <><div className="filter-row"><Segments label={t('عرض الدفعات')} value={view} onChange={setView} options={[{ value: 'MINE', label: t('مستنياك ({length})', { length: mine.length }) }, { value: 'ALL', label: t('كل المفتوح') }]} /></div>
    <RecoveryStatus {...desk} />{!page && desk.busy && <Skeleton />}{page && !shown.length && <Empty icon="check" title={view === 'MINE' ? t('مفيش دفعات مستنياك') : t('مفيش دفعات مفتوحة')} />}
    <div className="case-grid">{shown.map(row => <Card key={`${row.id}:${row.version}:${row.acknowledgedByPayee}`} row={row} locked={locked} simulated={!!page?.simulatedProvider} onReceive={() => step(row, 'acknowledgement', { amountPiasters: row.amountPiasters, acknowledge: true }, t('الاستلام اتسجل. التأكيد محتاج مراجع تاني.'))} onConfirm={() => step(row, 'simulated-confirmation', { confirm: true }, t('الدفعة اتأكدت في التجربة.'))} onReject={() => step(row, 'review', { state: 'REJECTED' }, t('الدفعة اترفضت. اللي سجّلها يقدر يسجّل واحدة صح.'))} />)}</div>
    {page?.nextBefore && <button disabled={desk.busy} onClick={() => read(() => load(page.nextBefore!))}>{t('دفعات أكتر')}</button>}</>}</>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('تأكيد المدفوعات')} roles={['FINANCE', 'ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <Payments session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>; }
