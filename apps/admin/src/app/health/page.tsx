'use client';
import { msg } from '../../l10n/text.mjs';
import { useI18n, useT } from '../../l10n/provider';
import Link from 'next/link';
import { Fragment, type ReactNode, useCallback, useEffect, useState } from 'react';
import SessionGate from '../session-gate';
import { usePortalTask } from '../portal-task';
import { Badge, Icon, PageHead, Refresh } from '../ui';
import { type AuditRow, parseAudit } from '../insights.mjs';
import { agoText } from '../lengths.mjs';
import AuditLine from '../audit/audit-line';
import type { WebSession } from '../web-session.mjs';

/** Is the service alive (Phase 6): database, background jobs, push, app crash reports. Counts and times only. */
type Age = { at: string; seconds: number } | null;
type Health = { checkedAt: string; version: string | null; database: { up: boolean; latencyMs: number; lastMigration: string | null };
  dispatchWorker: { enabled: boolean; lastRound: Age; late: boolean | null }; retention: { lastRun: Age; late: boolean | null };
  push: { provider: string; waiting: number }; clientErrorsLastDay: number; openSupportRequests: number; backups: { lastSuccessAt: string | null; late: boolean | null; lastDrillAt: string | null } };
const ago = (age: Age) => age ? agoText(age.seconds) : msg('ولا مرة');
const state = (late: boolean | null, on = true) => !on ? <Badge>{msg('مقفول')}</Badge> : late === null ? <Badge tone="warning">{msg('لسه ماشتغلش')}</Badge> : late ? <Badge tone="danger">{msg('متأخر')}</Badge> : <Badge tone="success">{msg('شغال')}</Badge>;

/** A long technical name may go to the next line only after an underscore. */
const inParts = (name: string) => name.split('_').map((part, i) => <Fragment key={i}>{i > 0 && <>_<wbr /></>}{part}</Fragment>);

type Part = { key: string; name: string; lines: ReactNode[]; chip: ReactNode; tone: 'success' | 'warning' | 'danger' | 'neutral'; more?: ReactNode };
function Board({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, date } = useI18n();
  const { busy, error, run } = usePortalTask(expired), [h, setH] = useState<Health | null>(null), [log, setLog] = useState<AuditRow[] | null>(null);
  const load = useCallback(() => run(async () => setH(await session.request<Health>('admin/health'))), [run, session]);
  useEffect(() => { void load(); }, [load]);
  // Opening the audit log is itself recorded, so its last events are read only when asked for.
  const openLog = () => run(async () => setLog(parseAudit(await session.request('admin/audit')).items.slice(0, 8)));
  const tone = (late: boolean | null, on = true): Part['tone'] => !on ? 'neutral' : late === null ? 'warning' : late ? 'danger' : 'success';
  const parts: Part[] = h ? [
    { key: 'database', name: t('قاعدة البيانات'), tone: h.database.up ? 'success' : 'danger', chip: h.database.up ? <Badge tone="success">{t('شغالة')}</Badge> : <Badge tone="danger">{t('واقفة')}</Badge>, lines: [t('زمن الرد: {ms} مللي ثانية', { ms: h.database.latencyMs }), <>{t('آخر تحديث للجداول:')} <bdi dir="ltr">{h.database.lastMigration ? inParts(h.database.lastMigration) : t('مش متاح لحساب التطبيق')}</bdi></>] },
    { key: 'dispatch', name: t('التوزيع التلقائي'), tone: tone(h.dispatchWorker.late, h.dispatchWorker.enabled), chip: state(h.dispatchWorker.late, h.dispatchWorker.enabled), lines: [t('آخر دورة: {when}', { when: ago(h.dispatchWorker.lastRound) }), t('بيلف كل 5 ثواني لما يكون شغال.')] },
    { key: 'retention', name: t('مسح البيانات القديمة'), tone: tone(h.retention.late), chip: state(h.retention.late), lines: [t('آخر مرة: {when}', { when: ago(h.retention.lastRun) }), t('مرة في اليوم. المدد قرار صاحب المشروع.')] },
    { key: 'push', name: t('إشعارات الموبايل'), tone: 'neutral', chip: <Badge>{t('مستنية تتبعت: {count}', { count: h.push.waiting })}</Badge>, lines: [h.push.provider === 'off' ? t('الإرسال مقفول من إعدادات السيرفر') : <>{t('المزوّد:')} <bdi dir="ltr">{h.push.provider}</bdi></>] },
    { key: 'crashes', name: t('أعطال التطبيقات'), tone: 'neutral', chip: null, lines: [t('آخر 24 ساعة: {count}', { count: h.clientErrorsLastDay })] },
    { key: 'support', name: t('خدمة العملاء'), tone: 'neutral', chip: null, lines: [t('طلبات مفتوحة: {count}', { count: h.openSupportRequests })] },
    { key: 'backups', name: t('النسخ الاحتياطي'), tone: h.backups.late === false ? 'success' : 'danger', chip: h.backups.late === null ? <Badge tone="danger">{t('مفيش نسخة متسجلة')}</Badge> : h.backups.late ? <Badge tone="danger">{t('متأخرة')}</Badge> : <Badge tone="success">{t('في معادها')}</Badge>, lines: [t('آخر نسخة: {at}', { at: h.backups.lastSuccessAt ? date(h.backups.lastSuccessAt, 'shortDateTime') : t('ولا مرة') })], more: <Link className="button" href="/backups">{t('التفاصيل')}</Link> },
  ] : [];
  return <><Refresh busy={busy} onClick={() => void load()} />
    <PageHead title={t('صحة النظام')}>{t('أرقام وأوقات بس، من غير بيانات أشخاص.')}</PageHead>
    {busy && <div className="progress" aria-hidden="true" />}{error && <p role="alert" className="portal-error">{t(error)}</p>}
    {h && <div className="health-layout">
      <section className="case-card" aria-labelledby="health-parts"><header><div><h3 id="health-parts">{t('الأجزاء')}</h3></div></header>
        <ul className="service-list health-list">{parts.map(part => <li key={part.key} data-tone={part.tone}><span className="figure-icon" aria-hidden="true"><Icon name={part.tone === 'success' ? 'tick' : part.tone === 'neutral' ? 'clock' : 'shield'} /></span>
          <div className="service-text"><strong>{part.name}</strong>{part.lines.map((line, index) => <small key={index}>{line}</small>)}</div>{part.chip ?? <span />}{part.more ?? <span />}</li>)}</ul>
        <p className="hint">{h.version ? t('اتقرى {at} • نسخة {version}', { at: date(h.checkedAt, 'shortDateTimeSeconds'), version: h.version }) : t('اتقرى {at}', { at: date(h.checkedAt, 'shortDateTimeSeconds') })}</p></section>
      <section className="case-card" aria-labelledby="health-audit"><header><div><h3 id="health-audit">{t('سجل المراجعة')}</h3></div><Link href="/audit">{t('افتح السجل كله')}</Link></header>
        {!log && <><p className="small-note">{t('مين عمل إيه ومتى. فتح السجل نفسه بيتسجل، علشان كده آخر الأحداث بتظهر لما تطلبها.')}</p><button disabled={busy} onClick={() => void openLog()}>{t('اعرض آخر الأحداث')}</button></>}
        {log && !log.length && <p className="small-note">{t('لسه مفيش أحداث.')}</p>}
        {log && log.length > 0 && <ul className="audit-rows">{log.map(row => <AuditLine key={row.id} row={row} />)}</ul>}</section></div>}</>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('صحة النظام')} roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <Board session={session} expired={expired} />}</SessionGate>; }
