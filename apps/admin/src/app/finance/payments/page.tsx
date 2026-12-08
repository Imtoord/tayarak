'use client';
import { useCallback, useEffect, useState } from 'react';
import { accepted } from '../../management.mjs';
import { flows, orderCode, parsePayments, type Payment, paymentStep } from '../../payments.mjs';
import RecoveryStatus from '../../recovery-status';
import RegionScope from '../../region-scope';
import SessionGate from '../../session-gate';
import { Badge, Empty, Icon, PageHead, Segments, Skeleton } from '../../ui';
import { useRecovery } from '../../use-recovery';
import { egp, type WebSession } from '../../web-session.mjs';

const cairo = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', dateStyle: 'medium', timeStyle: 'short' });
function Card({ row, locked, simulated, onReceive, onConfirm, onReject }: { row: Payment; locked: boolean; simulated: boolean; onReceive: () => void; onConfirm: () => void; onReject: () => void }) {
  const [agreed, setAgreed] = useState(false), step = paymentStep(row);
  return <article className="case-card"><header><div><h3>{flows[row.flow][0]}</h3><p>{row.shop}</p></div><Badge tone={step.tone}>{step.label}</Badge></header>
    <p className="case-total"><span>قيمة البضاعة</span><bdi>{egp(row.amountPiasters)}</bdi></p><p>سجّلها {row.paidBy} • طلب <bdi dir="ltr">{orderCode(row.orderId)}</bdi> • <time dateTime={row.createdAt}>{cairo.format(new Date(row.createdAt))}</time></p>
    {(row.canAcknowledge || row.canConfirm) && <><label className="check"><input type="checkbox" checked={agreed} onChange={event => setAgreed(event.target.checked)} />{row.canAcknowledge ? 'راجعت إن المبلغ وصل لحساب طيارك التجريبي.' : 'راجعت المبلغ والطرفين.'}</label>
      <div className="button-row">{row.canAcknowledge ? <button className="primary" disabled={locked || !agreed} onClick={onReceive}>تسجيل الاستلام</button> : <button className="primary" disabled={locked || !agreed || !simulated} onClick={onConfirm}>تأكيد الدفعة</button>}<button className="danger" disabled={locked} onClick={onReject}>رفض الدفعة</button></div></>}</article>;
}
function Payments({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [page, setPage] = useState<ReturnType<typeof parsePayments> | null>(null), [view, setView] = useState<'MINE' | 'ALL'>('MINE');
  const load = useCallback(async (before?: string) => {
    if (!before) setPage(null);
    const next = parsePayments(await session.request(`finance/claims?regionId=${encodeURIComponent(region)}${before ? `&before=${encodeURIComponent(before)}` : ''}`));
    setPage(old => before && old ? { ...next, items: [...old.items, ...next.items] } : next);
  }, [session, region]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(() => load()); }, [load]);
  const mine = page?.items.filter(row => row.canConfirm || row.canAcknowledge) ?? [], shown = view === 'MINE' ? mine : page?.items ?? [], step = (row: Payment, path: string, body: Record<string, unknown>, done: string) => desk.send(`finance/claims/${row.id}/${path}`, { expectedVersion: row.version, ...body }, done, () => load());
  return <><PageHead title="فلوس البضاعة المستنية تأكيد" actions={<button disabled={desk.busy} onClick={() => read(() => load())}><Icon name="refresh" />تحديث</button>}>اللي دفع بيسجّل، واللي استلم بيأكد، وبعدهم مراجع تالت. المحل مش بيسلّم البضاعة للمندوب قبل التأكيد. رسوم التوصيل والعمولة ليهم صفحة تانية.</PageHead>
    {page && !page.simulatedProvider && <p className="portal-error">شركة الدفع التجريبية مقفولة، فالتأكيد مش متاح دلوقتي.</p>}{page?.simulatedProvider && <p className="info-note">شركة الدفع هنا تجريبية. التأكيد بيتسجل في النظام بس، ومفيش فلوس بتتحرك.</p>}
    <div className="filter-row"><Segments label="عرض الدفعات" value={view} onChange={setView} options={[{ value: 'MINE', label: `مستنياك (${mine.length})` }, { value: 'ALL', label: 'كل المفتوح' }]} /></div>
    <RecoveryStatus {...desk} />{!page && desk.busy && <Skeleton />}{page && !shown.length && <Empty title={view === 'MINE' ? 'مفيش دفعات مستنياك' : 'مفيش دفعات مفتوحة'} />}
    <div className="case-grid">{shown.map(row => <Card key={`${row.id}:${row.version}:${row.acknowledgedByPayee}`} row={row} locked={locked} simulated={!!page?.simulatedProvider} onReceive={() => step(row, 'acknowledgement', { amountPiasters: row.amountPiasters, acknowledge: true }, 'الاستلام اتسجل. التأكيد محتاج مراجع تاني.')} onConfirm={() => step(row, 'simulated-confirmation', { confirm: true }, 'الدفعة اتأكدت في التجربة.')} onReject={() => step(row, 'review', { state: 'REJECTED' }, 'الدفعة اترفضت. اللي سجّلها يقدر يسجّل واحدة صح.')} />)}</div>
    {page?.nextBefore && <button disabled={desk.busy} onClick={() => read(() => load(page.nextBefore!))}>دفعات أكتر</button>}</>;
}
export default function Page() { return <SessionGate title="تأكيد المدفوعات" roles={['FINANCE', 'ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <Payments session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>; }
