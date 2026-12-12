'use client';
import { useCallback, useEffect, useState } from 'react';
import SessionGate from '../session-gate';
import { usePortalTask } from '../portal-task';
import { Badge, Empty, Icon, PageHead } from '../ui';
import type { WebSession } from '../web-session.mjs';

/**
 * F13.14: the last base backups and restore drills, as the backup service recorded them ("BackupRun"). Times, sizes and
 * durations only. See docs/production/runbooks/restore.md.
 */
type Run = { id: string; ok: boolean; at: string; name: string | null; bytes: number | null; seconds: number | null; offsite: boolean };
type Drill = Run & { migrations: number | null; counts: Record<string, number>; expectationMet: boolean };
type Status = { checkedAt: string; late: boolean | null; lateAfterHours: number; lastSuccess: Run | null; lastFailure: Run | null; lastOffsiteCopyAt: string | null; backups: Run[]; drills: Drill[] };
const when = (at: string) => new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(at));
const size = (bytes: number | null) => bytes === null ? '—' : bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : bytes >= 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
const duration = (s: number | null) => s === null ? '—' : s < 120 ? `${s} ثانية` : `${Math.round(s / 60)} دقيقة`;

function Board({ session, expired }: { session: WebSession; expired: () => void }) {
  const { busy, error, run } = usePortalTask(expired), [s, setS] = useState<Status | null>(null);
  const load = useCallback(() => run(async () => setS(await session.request<Status>('admin/backups'))), [run, session]);
  useEffect(() => { void load(); }, [load]);
  return <><PageHead title="النسخ الاحتياطي" actions={<button disabled={busy} onClick={() => void load()}><Icon name="refresh" />تحديث</button>}>آخر النسخ وتجارب الاسترجاع زي ما خدمة النسخ سجّلتها. أوقات وأحجام بس.</PageHead>
    {error && <p role="alert" className="portal-error">{error}</p>}
    {s && <div className="case-grid">
      <article className="case-card"><h3>آخر نسخة ناجحة {s.late === null ? <Badge tone="danger">مفيش ولا نسخة متسجلة</Badge> : s.late ? <Badge tone="danger">متأخرة</Badge> : <Badge tone="success">في معادها</Badge>}</h3>
        {s.lastSuccess ? <><p>{when(s.lastSuccess.at)}</p><p>الحجم: <bdi dir="ltr">{size(s.lastSuccess.bytes)}</bdi> • المدة: {duration(s.lastSuccess.seconds)}</p></> : <p>لسه.</p>}
        <p className="hint">المفروض نسخة كل يوم. لو عدّى أكتر من {s.lateAfterHours} ساعة تبقى متأخرة: بص على سجل خدمة النسخ.</p></article>
      <article className="case-card"><h3>نسخة برا السيرفر {s.lastOffsiteCopyAt ? <Badge tone="success">موجودة</Badge> : <Badge tone="warning">مفيش</Badge>}</h3>
        <p>{s.lastOffsiteCopyAt ? `آخر نسخة برا: ${when(s.lastOffsiteCopyAt)}` : 'النسخ كلها على نفس السيرفر. النسخة البرّانية المشفّرة محتاجة حساب تخزين من صاحب المشروع.'}</p></article>
      <article className="case-card"><h3>آخر فشل {s.lastFailure ? <Badge tone="danger">{when(s.lastFailure.at)}</Badge> : <Badge tone="success">مفيش</Badge>}</h3></article>
      <article className="case-card"><h3>آخر تجربة استرجاع {!s.drills[0] ? <Badge tone="warning">ماتعملتش</Badge> : s.drills[0].ok ? <Badge tone="success">نجحت</Badge> : <Badge tone="danger">فشلت</Badge>}</h3>
        {s.drills[0] ? <><p>{when(s.drills[0].at)} • المدة: {duration(s.drills[0].seconds)}</p>{s.drills[0].ok && <p>تحديثات الجداول: <bdi>{s.drills[0].migrations ?? '—'}</bdi>{s.drills[0].expectationMet ? ' • الفحص الإضافي عدّى' : ''}</p>}</> : <p className="hint">شغّلها من السيرفر (runbooks/restore.md) مرة في الشهر على الأقل.</p>}</article>
    </div>}
    {s && (s.backups.length ? <section className="report"><h2>آخر النسخ</h2>
      <table><thead><tr><th scope="col">الوقت</th><th scope="col">النتيجة</th><th scope="col">الحجم</th><th scope="col">المدة</th><th scope="col">برا السيرفر</th></tr></thead>
        <tbody>{s.backups.map(b => <tr key={b.id}><td>{when(b.at)}</td><td>{b.ok ? <Badge tone="success">نجحت</Badge> : <Badge tone="danger">فشلت</Badge>}</td><td><bdi dir="ltr">{size(b.bytes)}</bdi></td><td>{duration(b.seconds)}</td><td>{b.offsite ? 'أيوه' : 'لأ'}</td></tr>)}</tbody></table>
      {s.drills.length > 0 && <><h2>تجارب الاسترجاع</h2>
        <table><thead><tr><th scope="col">الوقت</th><th scope="col">النتيجة</th><th scope="col">المدة</th><th scope="col">من نسخة</th></tr></thead>
          <tbody>{s.drills.map(d => <tr key={d.id}><td>{when(d.at)}</td><td>{d.ok ? <Badge tone="success">نجحت</Badge> : <Badge tone="danger">فشلت</Badge>}</td><td>{duration(d.seconds)}</td><td><bdi dir="ltr">{d.name ?? '—'}</bdi></td></tr>)}</tbody></table></>}
    </section> : <Empty title="مفيش نسخ متسجلة لسه">خدمة النسخ بتسجّل كل نسخة هنا. لو السيرفر شغال من أكتر من يوم ومفيش حاجة، اتأكد إن خدمة backup شغالة.</Empty>)}
    {s && <p className="hint">اتقرى {when(s.checkedAt)}</p>}</>;
}
export default function Page() { return <SessionGate title="النسخ الاحتياطي" roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <Board session={session} expired={expired} />}</SessionGate>; }
