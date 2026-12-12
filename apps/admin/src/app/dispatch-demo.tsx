'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import { type GeoJSONSource, type Map as LibreMap, type Marker } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { initialState, position, transition } from './simulation.mjs';
type Point = [number, number];
type Fixture = { mode: 'DEMO'; route: Point[]; roads: Point[][]; stops: { id: string; label: string; kind: string; order: string; point: Point }[]; offer: { pickup: Point; dropoff: Point; routeExtension: Point[] } };
const line = (coordinates: Point[]) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates } });
export default function DispatchDemo() {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<LibreMap | null>(null);
  const rider = useRef<Marker | null>(null);
  const markers = useRef<Marker[]>([]);
  const [fixture, setFixture] = useState<Fixture | null>(null);
  const [state, setState] = useState(initialState);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [follow, setFollow] = useState(false);
  const [retry, setRetry] = useState(0);
  const send = useCallback((action: string) => setState(current => transition(current, action, (fixture?.route.length ?? 9) + (current.accepted ? 3 : 0))), [fixture]);
  useEffect(() => {
    const abort = new AbortController(); setError('');
    fetch('/demo/dispatch.json', { signal: abort.signal }).then(r => { if (!r.ok) throw new Error(); return r.json(); }).then(data => { if (data.mode !== 'DEMO') throw new Error(); setFixture(data); }).catch(e => { if (e.name !== 'AbortError') setError('تعذّر تحميل السيناريو. أعد المحاولة.'); });
    return () => abort.abort();
  }, [retry]);
  useEffect(() => {
    if (!fixture || !container.current) return;
    let instance: LibreMap;
    maplibregl.setWorkerUrl('/vendor/maplibre/maplibre-gl-worker.mjs');
    try { instance = new maplibregl.Map({ container: container.current, center: [31.005, 27.006], zoom: 14.7, minZoom: 11, maxZoom: 19, attributionControl: false, style: { version: 8, sources: {}, layers: [{ id: 'paper', type: 'background', paint: { 'background-color': '#efede4' } }] } }); }
    catch { setError('تعذّر تشغيل WebGL. فعّل تسريع الرسوم وأعد المحاولة. قائمة المحطات لسه متاحة.'); return; }
    map.current = instance;
    instance.addControl(new maplibregl.NavigationControl(), 'top-left');
    instance.addControl(new maplibregl.AttributionControl({ customAttribution: 'Tayarak synthetic map · CC0 · ليست طرقًا حقيقية', compact: false }));
    instance.on('error', () => setError('تعذّر عرض الخريطة. قائمة المحطات متاحة؛ أعد المحاولة.'));
    instance.on('dragstart', () => setFollow(false));
    instance.on('load', () => {
      instance.addSource('streets', { type: 'geojson', data: { type: 'FeatureCollection', features: fixture.roads.map(line) } });
      instance.addLayer({ id: 'streets', type: 'line', source: 'streets', paint: { 'line-color': '#fff', 'line-width': 14 } });
      instance.addSource('route', { type: 'geojson', data: line(fixture.route) });
      instance.addLayer({ id: 'route', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#e60012', 'line-width': 5 } });
      const dot = document.createElement('div'); dot.className = 'rider-marker'; dot.textContent = '➤'; dot.setAttribute('aria-label', 'مندوب تجريبي');
      rider.current = new maplibregl.Marker({ element: dot }).setLngLat(fixture.route[0]).addTo(instance); setReady(true);
    });
    return () => { setReady(false); markers.current.forEach(m => m.remove()); markers.current = []; rider.current?.remove(); rider.current = null; map.current = null; instance.remove(); };
  }, [fixture, retry]);
  useEffect(() => { if (!ready) return; const timer = setInterval(() => send('tick'), 1000); return () => clearInterval(timer); }, [send, ready]);
  useEffect(() => {
    const instance = map.current; if (!fixture || !instance || !ready) return;
    const route = state.accepted ? [...fixture.route, ...fixture.offer.routeExtension] : fixture.route;
    (instance.getSource('route') as GeoJSONSource).setData(line(route)); instance.setPaintProperty('route', 'line-color', state.frozen ? '#827b88' : '#e60012');
    const current = position(route, state.tick); rider.current?.setLngLat(current);
    if (rider.current) rider.current.getElement().style.background = state.stale || state.offline ? '#827b88' : '#e60012';
    if (follow) instance.easeTo({ center: current, duration: 700 });
  }, [fixture, state, ready, follow]);
  useEffect(() => {
    if (!fixture || !map.current || !ready) return; markers.current.forEach(m => m.remove());
    const stops = [...fixture.stops, ...(state.accepted ? [{ id: 'pickup-c', label: 'استلام • طلب ج', kind: 'pickup', order: 'DEMO-C', point: fixture.offer.pickup }, { id: 'drop-c', label: 'تسليم • طلب ج', kind: 'dropoff', order: 'DEMO-C', point: fixture.offer.dropoff }] : [])];
    markers.current = stops.map((stop, index) => {
      const element = document.createElement('button'); element.className = `stop-marker ${stop.kind}`; element.textContent = String(index + 1); element.setAttribute('aria-label', `${index + 1}. ${stop.label}`); // starts with the visible number (WCAG 2.5.3)
      return new maplibregl.Marker({ element }).setLngLat(stop.point).setPopup(new maplibregl.Popup({ offset: 20 }).setText(`${stop.label} • ${stop.order}`)).addTo(map.current!);
    });
  }, [fixture, ready, state.accepted]);
  function fit() { if (!fixture || !map.current || !ready) return; const route = state.accepted ? [...fixture.route, ...fixture.offer.routeExtension] : fixture.route; const bounds = new maplibregl.LngLatBounds(); route.forEach(p => bounds.extend(p)); map.current.fitBounds(bounds, { padding: 60, duration: 500 }); setFollow(false); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (ready) fit(); }, [ready]);
  return <>
    <section className="metrics" aria-label="ملخص تجريبي"><article><span>الطلبات النشطة</span><strong>{state.accepted ? '3' : '2'} <small>/ 3</small></strong><p>طلبات كاملة • عدة محلات</p></article><article><span>حالة المندوب التجريبي</span><strong className="state-word">{state.offline ? 'غير متصل' : state.stale ? 'موقع قديم' : 'متصل'}</strong><p>{state.offline || state.stale ? `آخر تحديث من ${state.age} ث` : 'لا يتم استخدام GPS حقيقي'}</p></article><article><span>الأموال والمعاملات</span><strong className="state-word">غير مفعّلة</strong><p>لا تحصيل • لا تحويل • لا أسعار حية</p></article></section>
    <div className="dispatch-layout"><section className="map-card" aria-label="خريطة المسار التجريبي"><div className="map-heading"><div><h3>مسار المندوب</h3><span>شبكة شوارع مصطنعة • مش خريطة خدمة حقيقية</span></div><span className="demo-pill">SIMULATION</span></div><div className="map" ref={container} />{!ready && !error && <div role="status" className="map-status">جاري تحميل الخريطة التجريبية…</div>}{error && <div role="alert" className="map-status">{error} <button onClick={() => setRetry(n => n + 1)}>إعادة المحاولة</button></div>}<div className="map-toolbar"><button onClick={() => send('play')} disabled={state.frozen || !ready}>{state.running ? 'إيقاف الحركة' : 'تشغيل المحاكاة'}</button><button onClick={fit} disabled={!ready}>كل المحطات</button><button onClick={() => setFollow(v => !v)} disabled={!ready} aria-pressed={follow}>متابعة المندوب</button><button onClick={() => send('reset')}>إعادة التجربة</button></div><p className="route-status" role="status">{state.frozen ? 'المسار متوقف للمراجعة بعد طلب إلغاء أ. باقي الطلبات محفوظة.' : 'الأصفر: استلام • الداكن: تسليم • الأحمر: مندوب تجريبي'}</p></section>
    <aside><section className="offer-card"><div className="eyebrow">عرض محلي / DEMO-C</div><h3>طلب جديد على الطريق</h3><p>استلام وتسليم إضافيين في السيناريو. القبول ده تجريبي ومش تعيين على الخادم.</p><div className="offer-meta"><span>دراجة نارية</span><span>{state.accepted ? 'تم القبول' : `${state.offerSeconds} ث متبقية`}</span></div><button className="primary" disabled={state.accepted || state.frozen || state.offline || state.stale || state.offerSeconds === 0} onClick={() => send('accept')}>{state.accepted ? 'تمت إضافة المحطتين ✓' : state.offerSeconds === 0 ? 'العرض انتهى • أعد التجربة' : 'قبول العرض التجريبي'}</button></section><section className="stops-card"><h3>محطات الرحلة</h3><ol>{fixture?.stops.map(stop => <li key={stop.id}><span className={`stop-dot ${stop.kind}`} /><div>{stop.label}<small>{stop.order}</small></div></li>)}{state.accepted && <><li><span className="stop-dot pickup" /><div>استلام • طلب ج<small>DEMO-C</small></div></li><li><span className="stop-dot dropoff" /><div>تسليم • طلب ج<small>DEMO-C</small></div></li></>}</ol></section></aside></div>
    <details className="scenarios"><summary>اختبار الحالات الاستثنائية</summary><div><button onClick={() => send('offline')}>{state.offline ? 'استعادة الاتصال' : 'انقطاع الاتصال'}</button><button onClick={() => send('stale')}>{state.stale ? 'تحديث الموقع' : 'موقع قديم'}</button><button onClick={() => send('freeze')} disabled={state.frozen}>طلب إلغاء أ • تجميد المسار</button></div><p>الانقطاع والموقع القديم يوقفوا الحركة والقبول. الإلغاء يجمّد المسار للمراجعة. دي حالات عرض محلية؛ اختبارات التزامن والسعة الحقيقية موجودة في API Phase 3.</p></details>
  </>;
}
