'use client';
import { fill, msg } from '../../l10n/text.mjs';
import { useI18n, useT } from '../../l10n/provider';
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
const ago = (age: Age) => !age ? msg('ولا مرة') : age.seconds < 120 ? fill('من {seconds} ثانية', { seconds: age.seconds }) : age.seconds < 7200 ? fill('من {round} دقيقة', { round: Math.round(age.seconds / 60) }) : fill('من {round} ساعة', { round: Math.round(age.seconds / 3600) });
const state = (late: boolean | null, on = true) => !on ? <Badge>{msg('مقفول')}</Badge> : late === null ? <Badge tone="warning">{msg('لسه ماشتغلش')}</Badge> : late ? <Badge tone="danger">{msg('متأخر')}</Badge> : <Badge tone="success">{msg('شغال')}</Badge>;

function Board({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, date } = useI18n();
  const { busy, error, run } = usePortalTask(expired), [h, setH] = useState<Health | null>(null);
  const load = useCallback(() => run(async () => setH(await session.request<Health>('admin/health'))), [run, session]);
  useEffect(() => { void load(); }, [load]);
  return <><PageHead title={t('صحة النظام')} actions={<button disabled={busy} onClick={() => void load()}><Icon name="refresh" /><span className="label">{t('تحديث')}</span></button>}>{t('أرقام وأوقات بس، من غير بيانات أشخاص.')}</PageHead>
    {error && <p role="alert" className="portal-error">{t(error)}</p>}
    {h && <div className="case-grid">
      <article className="case-card"><h3>{t('قاعدة البيانات')} {h.database.up ? <Badge tone="success">{t('شغالة')}</Badge> : <Badge tone="danger">{t('واقفة')}</Badge>}</h3><p>{t('زمن الرد: {ms} مللي ثانية', { ms: h.database.latencyMs })}</p><p>{t('آخر تحديث للجداول:')} <bdi dir="ltr">{h.database.lastMigration ?? t('مش متاح لحساب التطبيق')}</bdi></p></article>
      <article className="case-card"><h3>{t('التوزيع التلقائي')} {state(h.dispatchWorker.late, h.dispatchWorker.enabled)}</h3><p>{t('آخر دورة: {when}', { when: ago(h.dispatchWorker.lastRound) })}</p><p className="hint">{t('بيلف كل 5 ثواني لما يكون شغال.')}</p></article>
      <article className="case-card"><h3>{t('مسح البيانات القديمة')} {state(h.retention.late)}</h3><p>{t('آخر مرة: {when}', { when: ago(h.retention.lastRun) })}</p><p className="hint">{t('مرة في اليوم. المدد قرار صاحب المشروع (D7).')}</p></article>
      <article className="case-card"><h3>{t('إشعارات الموبايل')}</h3><p>{t('المزوّد:')} <bdi dir="ltr">{h.push.provider}</bdi></p><p>{t('مستنية تتبعت: {count}', { count: h.push.waiting })}</p></article>
      <article className="case-card"><h3>{t('أعطال التطبيقات')}</h3><p>{t('آخر 24 ساعة: {count}', { count: h.clientErrorsLastDay })}</p></article>
      <article className="case-card"><h3>{t('خدمة العملاء')}</h3><p>{t('طلبات مفتوحة: {count}', { count: h.openSupportRequests })}</p></article>
      <article className="case-card"><h3>{t('النسخ الاحتياطي')} {h.backups.late === null ? <Badge tone="danger">{t('مفيش نسخة متسجلة')}</Badge> : h.backups.late ? <Badge tone="danger">{t('متأخرة')}</Badge> : <Badge tone="success">{t('في معادها')}</Badge>}</h3><p>{t('آخر نسخة: {at}', { at: h.backups.lastSuccessAt ? date(h.backups.lastSuccessAt, 'shortDateTime') : t('ولا مرة') })}</p><Link href="/backups">{t('التفاصيل')}</Link></article>
    </div>}
    {h && <p className="hint">{h.version ? t('اتقرى {at} • نسخة {version}', { at: date(h.checkedAt, 'shortDateTimeSeconds'), version: h.version }) : t('اتقرى {at}', { at: date(h.checkedAt, 'shortDateTimeSeconds') })}</p>}</>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('صحة النظام')} roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <Board session={session} expired={expired} />}</SessionGate>; }
