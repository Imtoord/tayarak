'use client';
import { useI18n, useT } from '../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import SessionGate from '../session-gate';
import { usePortalTask } from '../portal-task';
import { Badge, Empty, PageHead, Refresh, Skeleton } from '../ui';
import type { WebSession } from '../web-session.mjs';

/**
 * F13.14: the last base backups and restore drills, as the backup service recorded them ("BackupRun"). Times, sizes and
 * durations only. See docs/production/runbooks/restore.md.
 */
type Run = { id: string; ok: boolean; at: string; name: string | null; bytes: number | null; seconds: number | null; offsite: boolean };
type Drill = Run & { migrations: number | null; counts: Record<string, number>; expectationMet: boolean };
type Status = { checkedAt: string; late: boolean | null; lateAfterHours: number; lastSuccess: Run | null; lastFailure: Run | null; lastOffsiteCopyAt: string | null; backups: Run[]; drills: Drill[] };
const size = (bytes: number | null) => bytes === null ? '—' : bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : bytes >= 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;

function Board({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, date } = useI18n();
  const when = (at: string) => date(at, 'dateTime');
  const duration = (seconds: number | null) => seconds === null ? '—' : seconds < 120 ? t('{seconds} ثانية', { seconds }) : t('{minutes} دقيقة', { minutes: Math.round(seconds / 60) });
  const { busy, error, run } = usePortalTask(expired), [s, setS] = useState<Status | null>(null);
  const load = useCallback(() => run(async () => setS(await session.request<Status>('admin/backups'))), [run, session]);
  useEffect(() => { void load(); }, [load]);
  return <><Refresh busy={busy} onClick={() => void load()} />
    <PageHead title={t('النسخ الاحتياطي')}>{t('آخر النسخ وتجارب الاسترجاع زي ما خدمة النسخ سجّلتها. أوقات وأحجام بس.')}</PageHead>
    {!s && busy && <Skeleton />}{error && <p role="alert" className="portal-error">{t(error)}</p>}
    {s && <div className="case-grid">
      <article className="case-card"><header><h3>{t('آخر نسخة ناجحة')}</h3>{s.late === null ? <Badge tone="danger">{t('مفيش ولا نسخة متسجلة')}</Badge> : s.late ? <Badge tone="danger">{t('متأخرة')}</Badge> : <Badge tone="success">{t('في معادها')}</Badge>}</header>
        {s.lastSuccess ? <><p>{when(s.lastSuccess.at)}</p><p>{t('الحجم: {size} • المدة: {duration}', { size: size(s.lastSuccess.bytes), duration: duration(s.lastSuccess.seconds) })}</p></> : <p>{t('لسه.')}</p>}
        <p className="hint">{t('لو عدّى أكتر من {hours} ساعة على آخر نسخة ناجحة تبقى متأخرة: بص على سجل خدمة النسخ.', { hours: s.lateAfterHours })}</p></article>
      <article className="case-card"><header><h3>{t('نسخة برا السيرفر')}</h3>{s.lastOffsiteCopyAt ? <Badge tone="success">{t('موجودة')}</Badge> : <Badge tone="warning">{t('مفيش')}</Badge>}</header>
        <p>{s.lastOffsiteCopyAt ? t('آخر نسخة برا: {when}', { when: when(s.lastOffsiteCopyAt) }) : t('النسخ كلها على نفس السيرفر. النسخة البرّانية المشفّرة محتاجة حساب تخزين من صاحب المشروع.')}</p></article>
      <article className="case-card"><header><h3>{t('آخر فشل')}</h3>{s.lastFailure ? <Badge tone="danger">{when(s.lastFailure.at)}</Badge> : <Badge tone="success">{t('مفيش')}</Badge>}</header></article>
      <article className="case-card"><header><h3>{t('آخر تجربة استرجاع')}</h3>{!s.drills[0] ? <Badge tone="warning">{t('ماتعملتش')}</Badge> : s.drills[0].ok ? <Badge tone="success">{t('نجحت')}</Badge> : <Badge tone="danger">{t('فشلت')}</Badge>}</header>
        {s.drills[0] ? <><p>{t('{when} • المدة: {duration}', { when: when(s.drills[0].at), duration: duration(s.drills[0].seconds) })}</p>{s.drills[0].ok && <p>{t('تحديثات الجداول: {count}', { count: s.drills[0].migrations ?? '—' })}{s.drills[0].expectationMet ? ` • ${t('الفحص الإضافي عدّى')}` : ''}</p>}</> : <p className="hint">{t('شغّلها من السيرفر (runbooks/restore.md) مرة في الشهر على الأقل.')}</p>}</article>
    </div>}
    {s && (s.backups.length ? <section className="report"><h2>{t('آخر النسخ')}</h2>
      <div className="table-card"><table className="data-table stack"><thead><tr><th scope="col">{t('الوقت')}</th><th scope="col">{t('النتيجة')}</th><th scope="col">{t('الحجم')}</th><th scope="col">{t('المدة')}</th><th scope="col">{t('برا السيرفر')}</th></tr></thead>
        <tbody>{s.backups.map(b => <tr key={b.id}><td>{when(b.at)}</td><td>{b.ok ? <Badge tone="success">{t('نجحت')}</Badge> : <Badge tone="danger">{t('فشلت')}</Badge>}</td><td data-label={t('الحجم')}><bdi dir="ltr">{size(b.bytes)}</bdi></td><td data-label={t('المدة')}>{duration(b.seconds)}</td><td data-label={t('برا السيرفر')}>{b.offsite ? t('أيوه') : t('لأ')}</td></tr>)}</tbody></table></div>
      {s.drills.length > 0 && <><h2>{t('تجارب الاسترجاع')}</h2>
        <div className="table-card"><table className="data-table stack"><thead><tr><th scope="col">{t('الوقت')}</th><th scope="col">{t('النتيجة')}</th><th scope="col">{t('المدة')}</th><th scope="col">{t('من نسخة')}</th></tr></thead>
          <tbody>{s.drills.map(d => <tr key={d.id}><td>{when(d.at)}</td><td>{d.ok ? <Badge tone="success">{t('نجحت')}</Badge> : <Badge tone="danger">{t('فشلت')}</Badge>}</td><td data-label={t('المدة')}>{duration(d.seconds)}</td><td data-label={t('من نسخة')}><bdi dir="ltr">{d.name ?? '—'}</bdi></td></tr>)}</tbody></table></div></>}
    </section> : <Empty icon="disk" title={t('مفيش نسخ متسجلة لسه')}>{t('خدمة النسخ بتسجّل كل نسخة هنا. لو السيرفر شغال من أكتر من يوم ومفيش حاجة، اتأكد إن خدمة backup شغالة.')}</Empty>)}
    {s && <p className="hint">{t('اتقرى {when}', { when: when(s.checkedAt) })}</p>}</>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('النسخ الاحتياطي')} roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <Board session={session} expired={expired} />}</SessionGate>; }
