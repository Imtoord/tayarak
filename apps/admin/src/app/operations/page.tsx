'use client';
import { msg } from '../../l10n/text.mjs';
import { useT } from '../../l10n/provider';
import { readRiders } from '../management.mjs';
import { useCallback, useEffect, useState } from 'react';
import DispatchDesk from './dispatch-desk';
import LiveOverdue from './live-overdue';
import ScheduledUpcoming from './scheduled-upcoming';
import SessionGate from '../session-gate';
import { WebSession } from '../web-session.mjs';
import { usePortalTask } from '../portal-task';
import AuthorizedMap, { type RouteView } from '../authorized-map';
import RiderMap from './rider-map';
type Region = { id: string; name: string };
type Rider = { id: string; displayName?: string; vehicleType: string; status: string; online: boolean; locationFresh: boolean; activeMasterOrderCount: number };
const vehicles: Record<string, string> = { MOTORCYCLE: msg('موتوسيكل'), BICYCLE: msg('عجلة'), TUKTUK: msg('توك توك'), CAR: msg('عربية') };
function Operations({ session, expired }: { session: WebSession; expired: () => void }) {
  const t = useT();
  const { busy, error, run: baseRun } = usePortalTask(expired);
  const [regions, setRegions] = useState<Region[]>([]), [region, setRegion] = useState(''), [riders, setRiders] = useState<Rider[]>([]), [selected, setSelected] = useState(''), [view, setView] = useState<RouteView | null>(null);
  const run = useCallback((action: () => Promise<void>) => baseRun(async () => { try { await action(); } catch (e) { setRiders([]); setSelected(''); setView(null); throw e; } }), [baseRun]);
  const pick = useCallback((id: string) => { setRegion(id); setRiders([]); setView(null); setSelected(''); if (id) void run(async () => setRiders(await readRiders<Rider>(session, id))); }, [run, session]);
  // Most staff cover one region, so there is nothing to choose.
  useEffect(() => { void run(async () => { const list = await session.request<Region[]>('regions'); setRegions(list); if (list.length === 1) { setRegion(list[0].id); setRiders(await readRiders<Rider>(session, list[0].id)); } }); }, [session, run]);
  return <><div className="portal-controls"><label>{t('منطقة الخدمة')}<select value={region} disabled={busy} onChange={event => pick(event.target.value)}><option value="">{t('اختار منطقة مصرح بيها للحساب')}</option>{regions.map(area => <option value={area.id} key={area.id}>{area.name}</option>)}</select></label><button disabled={busy || !region} onClick={() => void run(async () => { setView(null); setRiders(await readRiders<Rider>(session, region)); if (selected) setView(await session.request<RouteView>(`admin/riders/${encodeURIComponent(selected)}/route`)); })}>{t('تحديث المندوبين والمسار')}</button></div>{busy && <p role="status">{t('جاري التحديث…')}</p>}{error && <p role="alert" className="portal-error">{t(error)} {t('البيانات السابقة ممكن تكون قديمة.')}</p>}<div className="dispatch-layout"><section className="map-card"><h2 className="panel-title">{t('المندوبون في المنطقة')}</h2>{!region && <p className="route-status">{t('اختار منطقة علشان تشوف المندوبين المصرح ليك بيهم.')}</p>}{region && !riders.length && !busy && <p className="route-status">{t('مفيش مندوبين ظاهرين في المنطقة دي.')}</p>}{riders.map(rider => <button className={`rider-row ${selected === rider.id ? 'selected' : ''}`} key={rider.id} disabled={busy} onClick={() => { setSelected(rider.id); setView(null); void run(async () => setView(await session.request<RouteView>(`admin/riders/${encodeURIComponent(rider.id)}/route`))); }}><strong>{rider.displayName ?? t('مندوب')}</strong><span>{t('{vehicle} • {count} طلبات', { vehicle: vehicles[rider.vehicleType] ?? rider.vehicleType, count: rider.activeMasterOrderCount })}</span><small>{!rider.online ? t('غير متصل') : rider.locationFresh ? t('موقع حديث') : t('موقع قديم أو بدون موافقة')}</small></button>)}</section>{view ? <AuthorizedMap view={view} /> : <section className="offer-card"><h3>{t('اختار مندوب لمراجعة مساره')}</h3><p>{t('قراءة فقط بصلاحيات المنطقة. مفيش تعيين تلقائي أو تحويلات مالية من الشاشة دي.')}</p></section>}</div>{region && <RiderMap session={session} expired={expired} regionId={region} />}<DispatchDesk session={session} expired={expired} region={region} onRegion={pick} />{region && <LiveOverdue session={session} expired={expired} regionId={region} />}{region && <ScheduledUpcoming session={session} expired={expired} regionId={region} />}</>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('عمليات الخدمة')} roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <Operations session={session} expired={expired} />}</SessionGate>; }
