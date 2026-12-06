'use client';
import { useEffect, useRef, useState } from 'react';
import * as libre from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { mapTileUrl } from '../security-headers.mjs';

/** The owner's tile server, if the build names one (roadmap F4e). Without it the map shows stops on a plain background. */
const tiles = mapTileUrl();

export type RouteData = { id: string; version: number; isFrozen: boolean; mode: string; activeMasterOrderCount: number; maxOrders: number | null; riderLocation: { lat: number; lng: number } | null; stops: { key: string; orderId: string; kind: string; lat: number; lng: number }[]; geometry: { coordinates: [number, number][]; meters: number; seconds: number; isMock: boolean } | null };
export type RouteView = { route: RouteData | null; geometryState: string };
export const geometryLabel = (state: string) => ({ AVAILABLE: 'خط الطرق من الخدمة • السعر الأصلي محفوظ', NO_ROUTE: 'مفيش رحلة مقبولة حاليًا', DISABLED: 'خط الطرق غير مفعّل', STALE: 'الموقع أو الخطة قديمة • محتاجة تحديث من الخدمة', FROZEN: 'المسار متوقف للمراجعة • ممنوع استلام جديد', UNAVAILABLE: 'مزوّد الطرق مش متاح • مفيش مسافة بديلة محسوبة' })[state] ?? 'حدّث حالة المسار';

export default function AuthorizedMap({ view }: { view: RouteView }) {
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
      map = new libre.Map({ container: container.current, center: [first.lng, first.lat], zoom: 14, attributionControl: false, style: { version: 8, sources: tiles ? { osm: { type: 'raster', tiles: [tiles], tileSize: 256, maxzoom: 19, attribution: '© OpenStreetMap contributors' } } : {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#efede4' } }, ...(tiles ? [{ id: 'osm', type: 'raster' as const, source: 'osm' }] : [])] } });
      if (tiles) map.addControl(new libre.AttributionControl({ compact: false }), 'bottom-left');
      map.addControl(new libre.NavigationControl(), 'top-left');
      map.on('error', () => setError('تعذّر عرض الخريطة. المحطات مكتوبة تحت.'));
      map.on('load', () => {
        if (route.geometry && route.geometry.coordinates.length >= 2) {
          map.addSource('road', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: route.geometry.coordinates } } });
          map.addLayer({ id: 'road', type: 'line', source: 'road', paint: { 'line-color': '#e60012', 'line-width': 5 } });
        }
        const bounds = new libre.LngLatBounds();
        route.stops.forEach((stop, index) => {
          bounds.extend([stop.lng, stop.lat]); const element = document.createElement('button'); element.className = `stop-marker ${stop.kind === 'PICKUP' ? 'pickup' : 'dropoff'}`; element.textContent = String(index + 1); element.setAttribute('aria-label', `${stop.kind === 'PICKUP' ? 'استلام' : 'تسليم'} ${index + 1}`);
          markers.push(new libre.Marker({ element }).setLngLat([stop.lng, stop.lat]).addTo(map));
        });
        if (route.riderLocation) { const p: [number, number] = [route.riderLocation.lng, route.riderLocation.lat]; bounds.extend(p); markers.push(new libre.Marker({ color: '#e60012' }).setLngLat(p).addTo(map)); }
        map.fitBounds(bounds, { padding: 60, maxZoom: 16, duration: 0 });
      });
    } catch { setError('تعذّر تشغيل الخريطة. المحطات لسه متاحة.'); return; }
    return () => { markers.forEach(marker => marker.remove()); map.remove(); };
  }, [view]);
  return <section className="map-card"><div className="map-heading"><h3>مسار مقبول من الخدمة</h3><span className="notice">{view.route?.mode === 'SANDBOX' ? 'SANDBOX' : 'بيانات الحساب'}</span></div><p className="route-status">{view.route?.geometry?.isMock ? 'خط تجريبي مصطنع • مش طرق حقيقية أو سعر توصيل' : geometryLabel(view.geometryState)}</p>{view.route?.stops.length ? <><div className="map" ref={container} /><p className="route-status">طبقة الشوارع مش معدّة. العلامات من الخدمة؛ مفيش خطوط بديلة متخيلة.</p></> : <p className="route-status">مفيش محطات متاحة.</p>}{error && <p role="alert" className="map-status">{error}</p>}<ol className="route-list">{view.route?.stops.map((stop, index) => <li key={stop.key}>{index + 1}. {stop.kind === 'PICKUP' ? 'استلام من محل' : 'تسليم للعميل'}</li>)}</ol></section>;
}
