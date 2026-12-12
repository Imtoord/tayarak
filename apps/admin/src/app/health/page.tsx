'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import SessionGate from '../session-gate';
import { usePortalTask } from '../portal-task';
import { Badge, Icon, PageHead } from '../ui';
import type { WebSession } from '../web-session.mjs';

/** Is the service alive (Phase 6): database, background jobs, push, app crash reports. Counts and times only. */
type Age = { at: string; seconds: number } | null;
type Health = { checkedAt: string; version: string | null; database: { up: boolean; latencyMs: number; lastMigration: string | null };
  dispatchWorker: { enabled: boolean; lastRound: Age; late: boolean | null }; retention: { lastRun: Age; late: boolean | null };
  push: { provider: string; waiting: number }; clientErrorsLastDay: number; openSupportRequests: number; backups: { lastSuccessAt: string | null; late: boolean | null; lastDrillAt: string | null } };
const ago = (age: Age) => !age ? 'ولا مرة' : age.seconds < 120 ? `من ${age.seconds} ثانية` : age.seconds < 7200 ? `من ${Math.round(age.seconds / 60)} دقيقة` : `من ${Math.round(age.seconds / 3600)} ساعة`;
const state = (late: boolean | null, on = true) => !on ? <Badge>مقفول</Badge> : late === null ? <Badge tone="warning">لسه ماشتغلش</Badge> : late ? <Badge tone="danger">متأخر</Badge> : <Badge tone="success">شغال</Badge>;

function Board({ session, expired }: { session: WebSession; expired: () => void }) {
  const { busy, error, run } = usePortalTask(expired), [h, setH] = useState<Health | null>(null);
  const load = useCallback(() => run(async () => setH(await session.request<Health>('admin/health'))), [run, session]);
  useEffect(() => { void load(); }, [load]);
  return <><PageHead title="صحة النظام" actions={<button disabled={busy} onClick={() => void load()}><Icon name="refresh" />تحديث</button>}>أرقام وأوقات بس، من غير بيانات أشخاص.</PageHead>
    {error && <p role="alert" className="portal-error">{error}</p>}
    {h && <div className="case-grid">
      <article className="case-card"><h3>قاعدة البيانات {h.database.up ? <Badge tone="success">شغالة</Badge> : <Badge tone="danger">واقفة</Badge>}</h3><p>زمن الرد: <bdi>{h.database.latencyMs}</bdi> مللي ثانية</p><p>آخر تحديث للجداول: <bdi dir="ltr">{h.database.lastMigration ?? 'مش متاح لحساب التطبيق'}</bdi></p></article>
      <article className="case-card"><h3>التوزيع التلقائي {state(h.dispatchWorker.late, h.dispatchWorker.enabled)}</h3><p>آخر دورة: {ago(h.dispatchWorker.lastRound)}</p><p className="hint">بيلف كل 5 ثواني لما يكون شغال.</p></article>
      <article className="case-card"><h3>مسح البيانات القديمة {state(h.retention.late)}</h3><p>آخر مرة: {ago(h.retention.lastRun)}</p><p className="hint">مرة في اليوم. المدد قرار صاحب المشروع (D7).</p></article>
      <article className="case-card"><h3>إشعارات الموبايل</h3><p>المزوّد: <bdi dir="ltr">{h.push.provider}</bdi></p><p>مستنية تتبعت: <bdi>{h.push.waiting}</bdi></p></article>
      <article className="case-card"><h3>أعطال التطبيقات</h3><p>آخر 24 ساعة: <bdi>{h.clientErrorsLastDay}</bdi></p></article>
      <article className="case-card"><h3>خدمة العملاء</h3><p>طلبات مفتوحة: <bdi>{h.openSupportRequests}</bdi></p></article>
      <article className="case-card"><h3>النسخ الاحتياطي {h.backups.late === null ? <Badge tone="danger">مفيش نسخة متسجلة</Badge> : h.backups.late ? <Badge tone="danger">متأخرة</Badge> : <Badge tone="success">في معادها</Badge>}</h3><p>آخر نسخة: {h.backups.lastSuccessAt ? new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'short' }).format(new Date(h.backups.lastSuccessAt)) : 'ولا مرة'}</p><Link href="/backups">التفاصيل</Link></article>
    </div>}
    {h && <p className="hint">اتقرى {new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'medium' }).format(new Date(h.checkedAt))}{h.version ? ` • نسخة ${h.version}` : ''}</p>}</>;
}
export default function Page() { return <SessionGate title="صحة النظام" roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <Board session={session} expired={expired} />}</SessionGate>; }
