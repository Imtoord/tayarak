'use client';
import { useCallback, useEffect, useState } from 'react';
import { type AuditRow, auditLabels, entityLabels, parseAudit } from '../insights.mjs';
import { roleLabels } from '../accounts.mjs';
import RecoveryStatus from '../recovery-status';
import SessionGate from '../session-gate';
import { Empty, Icon, PageHead, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import type { WebSession } from '../web-session.mjs';

const cairo = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', dateStyle: 'medium', timeStyle: 'medium' });
type Filters = { regionId: string; action: string; entity: string; actorId: string };
const none: Filters = { regionId: '', action: '', entity: '', actorId: '' };
const query = (filters: Filters, before?: string) => { const q = new URLSearchParams(); for (const [key, value] of Object.entries(filters)) if (value.trim()) q.set(key, value.trim()); if (before) q.set('before', before); const text = q.toString(); return `admin/audit${text ? `?${text}` : ''}`; };

function Explorer({ session, expired }: { session: WebSession; expired: () => void }) {
  const desk = useRecovery(session, expired), { read } = desk;
  const [regions, setRegions] = useState<{ id: string; name: string }[]>([]), [choices, setChoices] = useState<{ actions: string[]; entities: string[] }>({ actions: [], entities: [] });
  const [form, setForm] = useState<Filters>(none), [applied, setApplied] = useState<Filters>(none), [rows, setRows] = useState<AuditRow[] | null>(null), [before, setBefore] = useState<string | null>(null);
  const fetchPage = useCallback(async (filters: Filters, from?: string) => {
    const page = parseAudit(await session.request(query(filters, from)));
    setRows(old => from && old ? [...old, ...page.items] : page.items); setBefore(page.nextBefore); setChoices({ actions: page.actions, entities: page.entities });
  }, [session]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(async () => { setRegions(await session.request<{ id: string; name: string }[]>('regions')); await fetchPage(none); }); }, [session]);
  const apply = () => { setApplied(form); setRows(null); setBefore(null); read(() => fetchPage(form)); };
  const set = (key: keyof Filters) => (event: { target: { value: string } }) => setForm({ ...form, [key]: event.target.value });
  return <><PageHead title="سجل المراجعة" actions={<button disabled={desk.busy} onClick={() => read(() => { setRows(null); return fetchPage(applied); })}><Icon name="refresh" />تحديث</button>}>مين عمل إيه ومتى بتوقيت القاهرة. بنعرض السبب اللي الموظف كتبه بس، من غير بيانات شخصية. فتح السجل نفسه بيتسجل.</PageHead>
    <form className="portal-controls audit-filters" onSubmit={event => { event.preventDefault(); apply(); }}>
      {regions.length > 1 && <label>المنطقة<select value={form.regionId} onChange={set('regionId')}><option value="">كل المناطق</option>{regions.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>}
      <label>نوع الحدث<select value={form.action} onChange={set('action')}><option value="">الكل</option>{choices.actions.map(code => <option key={code} value={code}>{auditLabels[code] ?? code}</option>)}</select></label>
      <label>اتعمل على<select value={form.entity} onChange={set('entity')}><option value="">الكل</option>{choices.entities.map(code => <option key={code} value={code}>{entityLabels[code] ?? code}</option>)}</select></label>
      <label>كود الموظف<input value={form.actorId} onChange={set('actorId')} maxLength={64} pattern="[A-Za-z0-9_\-]{1,64}" dir="ltr" autoComplete="off" /></label>
      <button type="submit" disabled={desk.busy}>بحث</button></form>
    <RecoveryStatus {...desk} />{!rows && desk.busy && <Skeleton />}
    {rows && !rows.length && <Empty title="مفيش أحداث بالفلاتر دي" />}
    {rows && rows.length > 0 && <ol className="timeline audit-list">{rows.map(row => <li key={row.id}><strong>{auditLabels[row.action] ?? row.action} • {entityLabels[row.entityKind] ?? row.entityKind}</strong>
      {row.reason && <p>{row.reason}</p>}
      <span>{row.actorName ?? 'النظام'}{row.actorRole && ` (${roleLabels[row.actorRole] ?? row.actorRole})`} • <time dateTime={row.createdAt}>{cairo.format(new Date(row.createdAt))}</time></span>
      <span className="audit-code" dir="ltr"><bdi>{row.action}</bdi> · <bdi>{row.entityId}</bdi></span></li>)}</ol>}
    {before && <button disabled={desk.busy} onClick={() => read(() => fetchPage(applied, before))}>أحداث أقدم</button>}</>;
}
export default function Page() { return <SessionGate title="سجل المراجعة" roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <Explorer session={session} expired={expired} />}</SessionGate>; }
