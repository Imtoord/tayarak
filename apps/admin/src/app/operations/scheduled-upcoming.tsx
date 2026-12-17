'use client';
import { useT } from '../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import { WebSession } from '../web-session.mjs';
import { usePortalTask } from '../portal-task';
import { parseUpcoming, slotText, upcomingLine, type Upcoming } from '../scheduled.mjs';
import { Select } from '../select';

/** Scheduled orders whose slot is in the next hours (directive F10.7), for staff to follow before dispatch starts. */
export default function ScheduledUpcoming({ session, expired, regionId }: { session: WebSession; expired: () => void; regionId: string }) {
  const t = useT();
  const { busy, error, run } = usePortalTask(expired);
  const [rows, setRows] = useState<Upcoming[] | null>(null), [hours, setHours] = useState(12);
  const load = useCallback(async () => { setRows(parseUpcoming(await session.request(`admin/scheduled-orders?regionId=${encodeURIComponent(regionId)}&hours=${hours}`))); }, [session, regionId, hours]);
  useEffect(() => { setRows(null); void run(load); const timer = setInterval(() => { if (document.visibilityState === 'visible') void run(load); }, 60000); return () => clearInterval(timer); }, [run, load]);
  return <section className="stops-card" aria-label={t('طلبات مجدولة جاية')}>
    <h2>{t('طلبات مجدولة جاية')}</h2>
    <div className="portal-controls"><label>{t('خلال')}<Select value={hours} disabled={busy} onChange={event => setHours(Number(event.target.value))}>{[3, 6, 12, 24, 48].map(h => <option key={h} value={h}>{t('{count} ساعة', { count: h })}</option>)}</Select></label></div>
    {error && <p role="alert" className="portal-error">{t(error)}</p>}
    {rows && !rows.length && <p>{t('مفيش طلبات مجدولة في الفترة دي.')}</p>}
    <ul>{rows?.map(r => <li key={r.id}><span><strong>{t('طلب {code}', { code: r.orderCode })}</strong>{r.isSandbox ? t(' • تجريبي') : ''} • {t(slotText(r.scheduledFor))}</span><span>{r.shops.map(s => s.name).join(t('، '))}</span><span className={r.scheduleIssue ? 'portal-error' : undefined}>{t(upcomingLine(r))}</span></li>)}</ul>
    <button disabled={busy} onClick={() => void run(load)}>{t('تحديث')}</button>
  </section>;
}
