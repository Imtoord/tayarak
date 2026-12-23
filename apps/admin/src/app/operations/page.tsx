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
import { Empty, Icon } from '../ui';
import { Select } from '../select';
type Region = { id: string; name: string };
type Rider = { id: string; displayName?: string; vehicleType: string; status: string; online: boolean; locationFresh: boolean; activeMasterOrderCount: number };
const vehicles: Record<string, string> = { MOTORCYCLE: msg('موتوسيكل'), BICYCLE: msg('عجلة'), TUKTUK: msg('توك توك'), CAR: msg('عربية') };
function Operations({ session, expired }: { session: WebSession; expired: () => void }) {
  const t = useT();
  const { busy, error, run: baseRun } = usePortalTask(expired);
  const [regions, setRegions] = useState<Region[]>([]), [region, setRegion] = useState(''), [team, setTeam] = useState<Rider[] | null>(null), [selected, setSelected] = useState(''), [view, setView] = useState<RouteView | null>(null);
  const run = useCallback((action: () => Promise<void>) => baseRun(async () => { try { await action(); } catch (e) { setSelected(''); setView(null); throw e; } }), [baseRun]);
  // Null until the service answered: a Rider list that failed is unknown, not empty. A route that failed says nothing about the list.
  const readTeam = useCallback(async (id: string) => { try { setTeam(await readRiders<Rider>(session, id)); } catch (e) { setTeam(null); throw e; } }, [session]);
  const pick = useCallback((id: string) => { setRegion(id); setTeam(null); setView(null); setSelected(''); if (id) void run(() => readTeam(id)); }, [run, readTeam]);
  // Most staff cover one region, so there is nothing to choose.
  useEffect(() => { void run(async () => { const list = await session.request<Region[]>('regions'); setRegions(list); if (list.length === 1) { setRegion(list[0].id); await readTeam(list[0].id); } }); }, [session, run, readTeam]);
  const riders = team ?? [];
  const online = riders.filter(rider => rider.online), fresh = online.filter(rider => rider.locationFresh);
  const order = (rider: Rider) => rider.online ? (rider.locationFresh ? 0 : 1) : 2;
  const sorted = [...riders].sort((a, b) => order(a) - order(b) || (a.displayName ?? '').localeCompare(b.displayName ?? '', 'ar'));
  const regionName = regions.find(area => area.id === region)?.name;
  const refresh = () => void run(async () => { setView(null); await readTeam(region); if (selected) setView(await session.request<RouteView>(`admin/riders/${encodeURIComponent(selected)}/route`)); });
  return <div className="ops">
    <div className="ops-toolbar">
      {regions.length > 1 ? <label>{t('المنطقة')}<Select value={region} disabled={busy} onChange={event => pick(event.target.value)}><option value="">{t('اختار منطقة')}</option>{regions.map(area => <option value={area.id} key={area.id}>{area.name}</option>)}</Select></label>
        : regionName && <p className="ops-region"><Icon name="map" />{regionName}</p>}
      {region && team && <div className="ops-stats" aria-label={t('المندوبين دلوقتي')}><span><strong>{fresh.length}</strong>{t('متصل بموقع حديث')}</span><span><strong>{online.length - fresh.length}</strong>{t('متصل من غير موقع حديث')}</span><span><strong>{riders.length - online.length}</strong>{t('مش متصل')}</span></div>}
      <button disabled={busy || !region} onClick={refresh}><Icon name="refresh" /><span className="label">{t('تحديث')}</span></button>
    </div>
    {busy && <p role="status" className="small-note">{t('جاري التحديث…')}</p>}{error && <p role="alert" className="portal-error">{t(error)} {t('البيانات السابقة ممكن تكون قديمة.')}</p>}
    {!region && !busy && <Empty title={t('اختار منطقة')}>{t('اختار المنطقة علشان تشوف الطلبات والمندوبين.')}</Empty>}
    {/* Design v5: the orders waiting for a Rider, the map, and the Riders, side by side. */}
    {region && <div className="ops-board"><DispatchDesk session={session} expired={expired} region={region} />
      <div className="ops-map">{selected && view ? <><div className="ops-map-bar"><strong>{t('مسار {name}', { name: riders.find(rider => rider.id === selected)?.displayName ?? t('المندوب') })}</strong><button onClick={() => { setSelected(''); setView(null); }}>{t('رجوع لكل المندوبين')}</button></div><AuthorizedMap view={view} /></>
          : <RiderMap key={region} session={session} expired={expired} regionId={region} compact />}</div>
      <section className="ops-section" aria-labelledby="ops-riders-title">
      <header className="ops-head"><h2 id="ops-riders-title">{t('المندوبين')}</h2><p>{t('دوس على مندوب علشان تشوف مساره على الخريطة.')}</p></header>
      <div className="ops-riders">
        <ul className="ops-rider-list">{team && !team.length && !busy && <li className="small-note">{t('مفيش مندوبين في المنطقة دي.')}</li>}
          {sorted.map(rider => { const state = !rider.online ? 'off' : rider.locationFresh ? 'on' : 'stale'; return <li key={rider.id}><button className="ops-rider" aria-pressed={selected === rider.id} disabled={busy} onClick={() => { setSelected(rider.id); setView(null); void run(async () => setView(await session.request<RouteView>(`admin/riders/${encodeURIComponent(rider.id)}/route`))); }}>
            <span className="ops-dot" data-state={state} aria-hidden="true" /><span className="ops-rider-name"><strong>{rider.displayName ?? t('مندوب')}</strong><small>{t('{vehicle} • {count} طلبات', { vehicle: t(vehicles[rider.vehicleType] ?? rider.vehicleType), count: rider.activeMasterOrderCount })}</small></span>
            <span className="ops-rider-state">{state === 'on' ? t('متصل') : state === 'stale' ? t('موقعه قديم') : t('مش متصل')}</span></button></li>; })}</ul>
      </div>
    </section></div>}
    {region && <div className="ops-extra" key={region}><LiveOverdue session={session} expired={expired} regionId={region} /><ScheduledUpcoming session={session} expired={expired} regionId={region} /></div>}
  </div>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('التوزيع')} roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <Operations session={session} expired={expired} />}</SessionGate>; }
