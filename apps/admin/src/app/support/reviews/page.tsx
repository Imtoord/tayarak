'use client';
import { msg } from '../../../l10n/text.mjs';
import { useI18n, useT } from '../../../l10n/provider';
import { accepted } from '../../management.mjs';
import { useCallback, useEffect, useState } from 'react';
import RecoveryStatus from '../../recovery-status';
import RegionScope from '../../region-scope';
import { appealStates, moderationChoices, parseQueue, type QueueItem, queueNext, type QueueState, queueStates, reasonOf, reportReasons, reviewKinds, reviewSources, reviewStates, starsLabel, starsText } from '../../reviews.mjs';
import SessionGate from '../../session-gate';
import { Badge, Empty, Icon, PageHead, Segments, Skeleton } from '../../ui';
import { useRecovery } from '../../use-recovery';
import type { WebSession } from '../../web-session.mjs';

type Step = { id: string; kind: 'HIDE' | 'RESTORE' | 'KEEP' | 'DROP' };
const labels: Record<Step['kind'], string> = { HIDE: msg('إخفاء التقييم'), RESTORE: msg('إرجاع التقييم'), KEEP: msg('إبقاء التقييم (رفض الاعتراض)'), DROP: msg('إخفاء التقييم (قبول الاعتراض)') };

function Queue({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const { t, date } = useI18n();
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [rows, setRows] = useState<QueueItem[] | null>(null), [step, setStep] = useState<Step | null>(null), [problem, setProblem] = useState('');
  const [state, setState] = useState<QueueState>('WAITING'), [next, setNext] = useState<string | null>(null);
  const load = useCallback(async (after?: string) => {
    const page = await session.request(`moderation/reviews?regionId=${encodeURIComponent(region)}&state=${state}${after ? `&after=${encodeURIComponent(after)}` : ''}`), items = parseQueue(page);
    setRows(old => after && old ? [...old, ...items.filter(item => !old.some(row => row.id === item.id))] : items); setNext(queueNext(page));
  }, [session, region, state]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setRows(null); setNext(null); setStep(null); read(() => load()); }, [load]);
  const submit = (row: QueueItem, event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); if (!step) return; setProblem('');
    let reason: string; try { reason = reasonOf(new FormData(event.currentTarget).get('reason')); } catch (e) { setProblem((e as Error).message); return; }
    const decision = step.kind === 'KEEP' || step.kind === 'DROP';
    desk.send(decision ? `reviews/${encodeURIComponent(row.id)}/appeal/decision` : `reviews/${encodeURIComponent(row.id)}/moderation`,
      decision ? { outcome: step.kind === 'DROP' ? 'HIDE' : 'KEEP', reason, expectedVersion: row.version } : { action: step.kind, reason, expectedVersion: row.version }, t('القرار اتسجل.'), async () => { setStep(null); await load(); });
  };
  return <><PageHead title={t('مراجعة التقييمات')} actions={<button disabled={desk.busy} onClick={() => read(() => load())}><Icon name="refresh" /><span className="label">{t('تحديث')}</span></button>}>{t('التقييمات اللي حد بلّغ عنها واعتراضات المحلات. بتشوف النص بس، من غير اسم الكاتب. القرار بيحتاج سبب وبيتسجل، ومبنغيّرش نص التقييم أو نجومه.')}</PageHead>
    <div className="filter-row"><Segments label={t('التقييمات')} value={state} disabled={desk.busy} options={queueStates} onChange={setState} /></div>
    <RecoveryStatus {...desk} error={problem || desk.error} />
    {!rows && desk.busy && <Skeleton />}{rows && !rows.length && <Empty title={state === 'WAITING' ? t('مفيش تقييمات محتاجة مراجعة') : t('لسه مفيش تقييمات اتاخد فيها قرار')} />}
    <div className="case-grid">{rows?.map(row => { const state = reviewStates[row.status], choices = moderationChoices(row), mine = step?.id === row.id ? step : null; return <article className="case-card" key={row.id}>
      <header><div><h3><span role="img" aria-label={t(starsLabel(row.rating))}>{starsText(row.rating)}</span> • {t(reviewKinds[row.kind])}</h3><p>{date(row.createdAt)}{row.source === 'ANYTHING' && ` • ${t(reviewSources.ANYTHING)}`}{row.synthetic && <> • {t('تجريبي')}</>}</p></div><Badge tone={state.tone}>{t(state.label)}</Badge></header>
      <blockquote>{row.comment ?? t('من غير تعليق')}</blockquote>
      {row.reports.length > 0 && <p><strong>{t('بلاغات ({count}):', { count: row.reports.length })}</strong> {row.reports.map((report, index) => <span key={index}>{index > 0 && t('، ')}{t(reportReasons[report.reasonCode])}{report.note && <> — {report.note}</>}</span>)}</p>}
      {row.appeal && <p><strong>{t(appealStates[row.appeal.status])}:</strong> {row.appeal.note}</p>}
      {mine ? <form onSubmit={event => submit(row, event)}><label>{t('{action} — السبب', { action: labels[mine.kind] })}<textarea name="reason" rows={2} maxLength={300} required /></label><div className="button-row"><button className="primary" disabled={locked}>{t('تأكيد')}</button><button type="button" disabled={locked} onClick={() => setStep(null)}>{t('إلغاء')}</button></div></form>
        : <div className="button-row">{choices.hide && <button disabled={locked} onClick={() => { setProblem(''); setStep({ id: row.id, kind: 'HIDE' }); }}>{t('إخفاء')}</button>}{choices.restore && <button disabled={locked} onClick={() => { setProblem(''); setStep({ id: row.id, kind: 'RESTORE' }); }}>{t('إرجاع')}</button>}
          {choices.decide && <><button disabled={locked} onClick={() => { setProblem(''); setStep({ id: row.id, kind: 'KEEP' }); }}>{t('رفض الاعتراض')}</button><button disabled={locked} onClick={() => { setProblem(''); setStep({ id: row.id, kind: 'DROP' }); }}>{t('قبول الاعتراض')}</button></>}</div>}</article>; })}</div>
    {next && <button disabled={desk.busy} onClick={() => read(() => load(next))}>{t('تقييمات أكتر')}</button>}</>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('مراجعة التقييمات')} roles={['SUPPORT', 'ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <Queue session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>; }
