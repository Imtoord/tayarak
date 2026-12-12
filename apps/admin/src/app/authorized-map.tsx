'use client';
import { msg } from '../l10n/text.mjs';
import { useT } from '../l10n/provider';
import { useEffect, useRef, useState } from 'react';
import * as libre from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { basemapStyle, mapProvider } from './basemap.mjs';

/** Protomaps through the API, the owner's raster tile server, or none (basemap.mjs). Without one the map shows stops on a plain background. */
const provider = mapProvider();

export type RouteData = { id: string; version: number; isFrozen: boolean; mode: string; activeMasterOrderCount: number; maxOrders: number | null; riderLocation: { lat: number; lng: number } | null; stops: { key: string; orderId: string; kind: string; lat: number; lng: number }[]; geometry: { coordinates: [number, number][]; meters: number; seconds: number; isMock: boolean } | null };
export type RouteView = { route: RouteData | null; geometryState: string };
export const geometryLabel = (state: string) => ({ AVAILABLE: msg('خط الطرق من الخدمة • السعر الأصلي محفوظ'), NO_ROUTE: msg('مفيش رحلة مقبولة حاليًا'), DISABLED: msg('خط الطرق غير مفعّل'), STALE: msg('الموقع أو الخطة قديمة • محتاجة تحديث من الخدمة'), FROZEN: msg('المسار متوقف للمراجعة • ممنوع استلام جديد'), UNAVAILABLE: msg('مزوّد الطرق مش متاح • مفيش مسافة بديلة محسوبة') })[state] ?? msg('حدّث حالة المسار');

export default function AuthorizedMap({ view }: { view: RouteView }) {
  const t = useT();
  // The map is made once per route; its markers read the language through a ref, so a switch does not rebuild it.
  const tRef = useRef(t); tRef.current = t;
  const container = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setError(''); const route = view.route;
    if (!container.current || !route || !route.stops.length) return;
    let map: libre.Map;
    const markers: libre.Marker[] = [];
    try {
      libre.setWorkerUrl('/vendor/maplibre/maplibre-gl-worker.mjs');
      const first = route.stops[0];
      map = new libre.Map({ container: container.current, center: [first.lng, first.lat], zoom: 14, attributionControl: false, style: basemapStyle(window.location.origin, provider) });
      if (provider !== 'none') map.addControl(new libre.AttributionControl({ compact: false }), 'bottom-left');
      map.addControl(new libre.NavigationControl(), 'top-left');
      map.on('error', () => setError(msg('تعذّر عرض الخريطة. المحطات مكتوبة تحت.')));
      map.on('load', () => {
        const t = tRef.current;
        if (route.geometry && route.geometry.coordinates.length >= 2) {
          map.addSource('road', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: route.geometry.coordinates } } });
          map.addLayer({ id: 'road', type: 'line', source: 'road', paint: { 'line-color': '#e60012', 'line-width': 5 } });
        }
        const bounds = new libre.LngLatBounds();
        route.stops.forEach((stop, index) => {
          bounds.extend([stop.lng, stop.lat]); const element = document.createElement('button'); element.className = `stop-marker ${stop.kind === 'PICKUP' ? 'pickup' : 'dropoff'}`; element.textContent = String(index + 1); element.setAttribute('aria-label', stop.kind === 'PICKUP' ? t('استلام {number}', { number: index + 1 }) : t('تسليم {number}', { number: index + 1 }));
          markers.push(new libre.Marker({ element }).setLngLat([stop.lng, stop.lat]).addTo(map));
        });
        if (route.riderLocation) { const p: [number, number] = [route.riderLocation.lng, route.riderLocation.lat]; bounds.extend(p); markers.push(new libre.Marker({ color: '#e60012' }).setLngLat(p).addTo(map)); }
        map.fitBounds(bounds, { padding: 60, maxZoom: 16, duration: 0 });
      });
    } catch { setError(msg('تعذّر تشغيل الخريطة. المحطات لسه متاحة.')); return; }
    return () => { markers.forEach(marker => marker.remove()); map.remove(); };
  }, [view]);
  return <section className="map-card"><div className="map-heading"><h3>{t('مسار مقبول من الخدمة')}</h3><span className="notice">{view.route?.mode === 'SANDBOX' ? 'SANDBOX' : t('بيانات الحساب')}</span></div><p className="route-status">{view.route?.geometry?.isMock ? t('خط تجريبي مصطنع • مش طرق حقيقية أو سعر توصيل') : t(geometryLabel(view.geometryState))}</p>{view.route?.stops.length ? <><div className="map" ref={container} />{provider === 'none' && <p className="route-status">{t('طبقة الشوارع مش معدّة. العلامات من الخدمة؛ مفيش خطوط بديلة متخيلة.')}</p>}</> : <p className="route-status">{t('مفيش محطات متاحة.')}</p>}{error && <p role="alert" className="map-status">{t(error)}</p>}<ol className="route-list">{view.route?.stops.map((stop, index) => <li key={stop.key}>{stop.kind === 'PICKUP' ? t('{number}. استلام من محل', { number: index + 1 }) : t('{number}. تسليم للعميل', { number: index + 1 })}</li>)}</ol></section>;
}
