'use client';
import { msg } from '../../l10n/text.mjs';
import { useT } from '../../l10n/provider';
import { useEffect, useRef, useState } from 'react';
import * as libre from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { basemapStyle, mapProvider } from '../basemap.mjs';
import type { WebSession } from '../web-session.mjs';
import { ApiError } from '../web-session.mjs';

/** Every online Rider of the region with a fresh position (Phase 6). Refreshes every 30 s while the page is visible. */
type Live = { riderId: string; name: string; vehicleType: string; lat: number; lng: number; ageSeconds: number; activeOrders: number; frozen: boolean };
type Answer = { riders: Live[]; hiddenStaleOrNoConsent: number };
const provider = mapProvider();
const vehicles: Record<string, string> = { BICYCLE: msg('عجلة'), MOTORCYCLE: msg('موتوسيكل'), TUKTUK: msg('توك توك'), CAR: msg('عربية') };

/** [compact]: only the map and its notes, for the operations page that lists the Riders beside it. */
export default function RiderMap({ session, expired, regionId, compact = false }: { session: WebSession; expired: () => void; regionId: string; compact?: boolean }) {
  const t = useT();
  const container = useRef<HTMLDivElement>(null), map = useRef<libre.Map | null>(null), markers = useRef<libre.Marker[]>([]);
  const [data, setData] = useState<Answer | null>(null), [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    const load = async () => {
      if (document.visibilityState !== 'visible') return;
      try { const next = await session.request<Answer>(`admin/regions/${encodeURIComponent(regionId)}/riders/map`); if (alive) { setData(next); setError(''); } }
      catch (e) { if (e instanceof ApiError && e.status === 401) expired(); else if (alive) setError(msg('تعذّر تحديث مواقع المندوبين.')); }
    };
    void load(); const timer = setInterval(() => void load(), 30_000);
    return () => { alive = false; clearInterval(timer); };
  }, [session, expired, regionId]);
  useEffect(() => {
    if (!container.current || !data?.riders.length) return;
    try {
      libre.setWorkerUrl('/vendor/maplibre/maplibre-gl-worker.mjs');
      if (!map.current) {
        map.current = new libre.Map({ container: container.current, center: [data.riders[0].lng, data.riders[0].lat], zoom: 13, attributionControl: false, style: basemapStyle(window.location.origin, provider) });
        if (provider !== 'none') map.current.addControl(new libre.AttributionControl({ compact: false }), 'bottom-left');
        map.current.addControl(new libre.NavigationControl(), 'top-left');
      }
      markers.current.forEach(m => m.remove()); markers.current = [];
      const bounds = new libre.LngLatBounds();
      for (const r of data.riders) {
        bounds.extend([r.lng, r.lat]);
        const popup = new libre.Popup({ offset: 20 }).setText(t('{name} • {vehicle} • {count} طلب • من {seconds} ثانية', { name: r.name, vehicle: vehicles[r.vehicleType] ?? r.vehicleType, count: r.activeOrders, seconds: r.ageSeconds }));
        markers.current.push(new libre.Marker({ color: r.activeOrders ? '#e60012' : '#2b2038' }).setLngLat([r.lng, r.lat]).setPopup(popup).addTo(map.current));
      }
      map.current.fitBounds(bounds, { padding: 60, maxZoom: 15, duration: 0 });
    } catch { setError(msg('تعذّر تشغيل الخريطة. القايمة تحت.')); }
  }, [data, t]);
  useEffect(() => () => { markers.current.forEach(m => m.remove()); map.current?.remove(); map.current = null; }, []);
  return <section className="map-card" aria-labelledby="rider-map-title"><div className="map-heading"><h3 id="rider-map-title">{t('المندوبين المتصلين دلوقتي')}</h3><span className="notice">{t('بيتحدث كل 30 ثانية')}</span></div>
    {error && <p role="alert" className="portal-error">{t(error)}</p>}
    {data && !data.riders.length && <p className="route-status">{t('مفيش مندوب متصل بموقع حديث في المنطقة.')}</p>}
    {!!data?.riders.length && <div ref={container} className="map-frame" style={{ height: compact ? 420 : 360 }} />}
    {!compact && !!data?.riders.length && <ul className="line-items">{data.riders.map(r => <li key={r.riderId}><span>{r.name} • {t(vehicles[r.vehicleType] ?? r.vehicleType)}{r.frozen ? t(' • متوقف') : ''}</span><span>{t('{count} طلب • من {seconds} ثانية', { count: r.activeOrders, seconds: r.ageSeconds })}</span></li>)}</ul>}
    {data && data.hiddenStaleOrNoConsent > 0 && <p className="hint">{t('{count} مندوب متصل من غير موقع حديث مش ظاهرين على الخريطة.', { count: data.hiddenStaleOrNoConsent })}</p>}
    <p className="hint">{t('المواقع مقرّبة لحوالي 11 متر، وكل فتح للخريطة بيتسجل.')}</p></section>;
}
