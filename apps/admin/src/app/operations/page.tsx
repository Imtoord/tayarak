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
import { ordersText } from '../settlements.mjs';
import { Refresh } from '../ui';
import RegionScope from '../region-scope';
type Rider = { id: string; displayName?: string; vehicleType: string; status: string; online: boolean; locationFresh: boolean; activeMasterOrderCount: number };
const vehicles: Record<string, string> = { MOTORCYCLE: msg('موتوسيكل'), BICYCLE: msg('عجلة'), TUKTUK: msg('توك توك'), CAR: msg('عربية') };
function Operations({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const t = useT();
  const { busy, error, run: baseRun } = usePortalTask(expired);
  const [team, setTeam] = useState<Rider[] | null>(null), [selected, setSelected] = useState(''), [view, setView] = useState<RouteView | null>(null), [round, setRound] = useState(0);
  const run = useCallback((action: () => Promise<void>) => baseRun(async () => { try { await action(); } catch (e) { setSelected(''); setView(null); throw e; } }), [baseRun]);
  // Null until the service answered: a Rider list that failed is unknown, not empty. A route that failed says nothing about the list.
  const readTeam = useCallback(async () => { try { setTeam(await readRiders<Rider>(session, region)); } catch (e) { setTeam(null); throw e; } }, [session, region]);
  useEffect(() => { void run(readTeam); }, [run, readTeam]);
  const riders = team ?? [];
  const online = riders.filter(rider => rider.online), fresh = online.filter(rider => rider.locationFresh);
  const order = (rider: Rider) => rider.online ? (rider.locationFresh ? 0 : 1) : 2;
  const sorted = [...riders].sort((a, b) => order(a) - order(b) || (a.displayName ?? '').localeCompare(b.displayName ?? '', 'ar'));
  const refresh = () => void run(async () => { setRound(n => n + 1); setView(null); await readTeam(); if (selected) setView(await session.request<RouteView>(`admin/riders/${encodeURIComponent(selected)}/route`)); });
  return <div className="ops">
    <Refresh busy={busy} onClick={refresh} />
    {team && <div className="ops-stats" aria-label={t('المندوبين دلوقتي')}><span><strong>{fresh.length}</strong>{t('متصل بموقع حديث')}</span><span><strong>{online.length - fresh.length}</strong>{t('متصل من غير موقع حديث')}</span><span><strong>{riders.length - online.length}</strong>{t('مش متصل')}</span></div>}
    {busy && <><p role="status" className="visually-hidden">{t('جاري التحديث…')}</p><div className="progress" aria-hidden="true" /></>}{error && <p role="alert" className="portal-error">{t(error)} {t('البيانات السابقة ممكن تكون قديمة.')}</p>}
    {/* Design v5: the orders waiting for a Rider, the map, and the Riders, side by side. */}
    <div className="ops-board"><DispatchDesk session={session} expired={expired} region={region} round={round} />
      <div className="ops-map">{selected && view ? <><div className="ops-map-bar"><strong>{t('مسار {name}', { name: riders.find(rider => rider.id === selected)?.displayName ?? t('المندوب') })}</strong><button onClick={() => { setSelected(''); setView(null); }}>{t('رجوع لكل المندوبين')}</button></div><AuthorizedMap view={view} /></>
          : <RiderMap key={region} session={session} expired={expired} regionId={region} compact />}</div>
      <section className="ops-section" aria-labelledby="ops-riders-title">
      <header className="ops-head"><h2 id="ops-riders-title">{t('المندوبين')}</h2><p>{t('دوس على مندوب علشان تشوف مساره على الخريطة.')}</p></header>
      <div className="ops-riders">
        <ul className="ops-rider-list">{team && !team.length && !busy && <li className="small-note">{t('مفيش مندوبين في المنطقة دي.')}</li>}
          {sorted.map(rider => { const state = !rider.online ? 'off' : rider.locationFresh ? 'on' : 'stale'; return <li key={rider.id}><button className="ops-rider" aria-pressed={selected === rider.id} disabled={busy} onClick={() => { setSelected(rider.id); setView(null); void run(async () => setView(await session.request<RouteView>(`admin/riders/${encodeURIComponent(rider.id)}/route`))); }}>
            <span className="ops-dot" data-state={state} aria-hidden="true" /><span className="ops-rider-name"><strong>{rider.displayName ?? t('مندوب')}</strong><small>{t(vehicles[rider.vehicleType] ?? rider.vehicleType)} • {t(ordersText(rider.activeMasterOrderCount))}</small></span>
            <span className="ops-rider-state">{state === 'on' ? t('متصل') : state === 'stale' ? t('موقعه قديم') : t('مش متصل')}</span></button></li>; })}</ul>
      </div>
    </section></div>
    <div className="ops-extra"><LiveOverdue session={session} expired={expired} regionId={region} round={round} /><ScheduledUpcoming session={session} expired={expired} regionId={region} round={round} /></div>
  </div>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('التوزيع')} roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <Operations session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>; }
