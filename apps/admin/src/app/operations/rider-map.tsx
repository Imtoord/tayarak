'use client';
import { msg } from '../../l10n/text.mjs';
import { useT } from '../../l10n/provider';
import { useEffect, useRef, useState } from 'react';
import * as libre from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Empty } from '../ui';
import { basemapStyle, mapProvider } from '../basemap.mjs';
import { agoText } from '../lengths.mjs';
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
  const container = useRef<HTMLDivElement>(null), map = useRef<libre.Map | null>(null), markers = useRef(new Map<string, { marker: libre.Marker; popup: libre.Popup; color: string }>());
  // Once the person moves the map or opens a Rider, the refresh leaves the view where they put it.
  const touched = useRef(false), hold = () => { touched.current = true; }, expiredRef = useRef(expired);
  expiredRef.current = expired;
  const [data, setData] = useState<Answer | null>(null), [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    const load = async () => {
      if (document.visibilityState !== 'visible') return;
      try { const next = await session.request<Answer>(`admin/regions/${encodeURIComponent(regionId)}/riders/map`); if (alive) { setData(next); setError(''); } }
      catch (e) { if (e instanceof ApiError && e.status === 401) expiredRef.current(); else if (alive) setError(msg('تعذّر تحديث مواقع المندوبين.')); }
    };
    void load(); const timer = setInterval(() => void load(), 30_000);
    return () => { alive = false; clearInterval(timer); };
  }, [session, regionId]);
  const close = () => { markers.current.forEach(pin => pin.marker.remove()); markers.current.clear(); map.current?.remove(); map.current = null; touched.current = false; };
  useEffect(() => {
    // The box leaves the page with the last Rider, so its map goes too: the next Rider needs one in the new box.
    if (!container.current || !data?.riders.length) { close(); return; }
    try {
      libre.setWorkerUrl('/vendor/maplibre/maplibre-gl-worker.mjs');
      if (!map.current) {
        map.current = new libre.Map({ container: container.current, center: [data.riders[0].lng, data.riders[0].lat], zoom: 13, attributionControl: false, style: basemapStyle(window.location.origin, provider) });
        if (provider !== 'none') map.current.addControl(new libre.AttributionControl({ compact: false }), 'bottom-left');
        map.current.addControl(new libre.NavigationControl(), 'top-left');
      }
      const bounds = new libre.LngLatBounds(), shown = new Set(data.riders.map(r => r.riderId));
      for (const [id, { marker }] of markers.current) if (!shown.has(id)) { marker.remove(); markers.current.delete(id); }
      for (const r of data.riders) {
        bounds.extend([r.lng, r.lat]);
        const color = r.activeOrders ? '#e60012' : '#2b2038', words = t('{name} • {vehicle} • {count} طلب • {ago}', { name: r.name, vehicle: vehicles[r.vehicleType] ?? r.vehicleType, count: r.activeOrders, ago: agoText(r.ageSeconds) });
        let pin = markers.current.get(r.riderId);
        // The marker moves in place, so an open popup stays open; only a Rider who became busy or free gets a new one.
        if (pin?.color === color) { pin.marker.setLngLat([r.lng, r.lat]); pin.popup.setText(words); continue; }
        pin?.marker.remove();
        const popup = new libre.Popup({ offset: 20, focusAfterOpen: false }).setText(words);
        pin = { color, popup, marker: new libre.Marker({ color }).setLngLat([r.lng, r.lat]).setPopup(popup).addTo(map.current) };
        markers.current.set(r.riderId, pin);
      }
      if (!touched.current) map.current.fitBounds(bounds, { padding: 60, maxZoom: 15, duration: 0 });
    } catch { setError(msg('تعذّر تشغيل الخريطة. القايمة تحت.')); }
  }, [data, t]);
  useEffect(() => close, []);
  return <section className="map-card" aria-labelledby="rider-map-title"><div className="map-heading"><h3 id="rider-map-title">{t('المندوبين المتصلين دلوقتي')}</h3><small className="muted">{t('بيتحدث كل 30 ثانية')}</small></div>
    {error && <p role="alert" className="portal-error">{t(error)}</p>}
    {data && !data.riders.length && <Empty icon="map" title={t('مفيش مندوب متصل بموقع حديث في المنطقة.')} />}
    {!!data?.riders.length && <div ref={container} onPointerDownCapture={hold} onWheelCapture={hold} onKeyDownCapture={hold} className="map-frame" style={{ height: compact ? 420 : 360 }} />}
    {!compact && !!data?.riders.length && <ul className="line-items">{data.riders.map(r => <li key={r.riderId}><span>{r.name} • {t(vehicles[r.vehicleType] ?? r.vehicleType)}{r.frozen ? t(' • متوقف') : ''}</span><span>{t('{count} طلب • {ago}', { count: r.activeOrders, ago: agoText(r.ageSeconds) })}</span></li>)}</ul>}
    <div className="map-notes">{data && data.hiddenStaleOrNoConsent > 0 && <p className="hint">{t('{count} مندوب متصل من غير موقع حديث مش ظاهرين على الخريطة.', { count: data.hiddenStaleOrNoConsent })}</p>}
    <p className="hint">{t('المواقع مقرّبة لحوالي 11 متر، وكل فتح للخريطة بيتسجل.')}</p></div></section>;
}
