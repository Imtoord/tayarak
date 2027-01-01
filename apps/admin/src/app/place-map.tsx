'use client';
import { useT } from '../l10n/provider';
import { useEffect, useRef } from 'react';
import * as libre from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { basemapStyle, mapProvider } from './basemap.mjs';
import { nudge, type Place } from './place.mjs';
import type { Boundary } from './region-boundary.mjs';

/** Egypt, for a region that has neither a boundary nor a shop yet. */
const country = { center: [30.8, 27.6] as [number, number], zoom: 5 };
const pin = 'M16 1C8 1 2 7 2 14.6 2 25 16 41 16 41s14-16 14-26.400C30 7 24 1 16 1Z';

/** The street map with one pin. A drag, a tap on the map or the arrow keys on the pin move it; [onMove] gets each new place. */
export default function PlaceMap({ place, near, boundary, onMove, onFail, say }: { place: Place | null; near: Place | null; boundary: Boundary | null; onMove: (place: Place) => void; onFail: () => void; say?: ReturnType<typeof useT> }) {
  const own = useT(), t = say ?? own;
  const container = useRef<HTMLDivElement>(null), map = useRef<libre.Map | null>(null), marker = useRef<libre.Marker | null>(null), at = useRef(place), moved = useRef(onMove), failed = useRef(onFail), words = useRef(t), label = useRef('');
  label.current = t('مكان المحل. حرّك العلامة بالأسهم.');
  moved.current = onMove; failed.current = onFail; words.current = t;
  // Made once: a new place only moves the pin, so the person keeps the zoom they chose.
  const show = (next: Place, travel: boolean) => {
    const board = map.current; if (!board) return;
    at.current = next;
    if (!marker.current) {
      const element = document.createElement('button'); element.type = 'button'; element.className = 'place-pin';
      element.setAttribute('aria-label', label.current);
      element.innerHTML = `<svg viewBox="0 0 32 42" aria-hidden="true" focusable="false"><path d="${pin}"/><circle cx="16" cy="15" r="5.500"/></svg>`;
      element.addEventListener('keydown', event => { const step = at.current && nudge(at.current, event.key, event.shiftKey); if (!step) return; event.preventDefault(); event.stopPropagation(); show(step, false); moved.current(step); });
      element.addEventListener('click', event => event.stopPropagation());
      marker.current = new libre.Marker({ element, anchor: 'bottom', draggable: true });
      marker.current.on('dragend', () => { const point = marker.current!.getLngLat(), dropped = { lat: Math.round(point.lat * 1e6) / 1e6, lng: Math.round(point.lng * 1e6) / 1e6 }; at.current = dropped; moved.current(dropped); });
      marker.current.setLngLat([next.lng, next.lat]).addTo(board);
    } else marker.current.setLngLat([next.lng, next.lat]);
    if (travel) board.jumpTo({ center: [next.lng, next.lat], zoom: Math.max(board.getZoom(), 16.5) });
  };
  useEffect(() => {
    if (!container.current) return;
    try {
      libre.setWorkerUrl('/vendor/maplibre/maplibre-gl-worker.mjs');
      const first = at.current ?? near, t = words.current;
      const board = new libre.Map({ container: container.current, ...(first ? { center: [first.lng, first.lat] as [number, number], zoom: at.current ? 16.5 : 13 } : country), attributionControl: false, dragRotate: false, pitchWithRotate: false, style: basemapStyle(window.location.origin, mapProvider()), locale: { 'NavigationControl.ZoomIn': t('قرّب الخريطة'), 'NavigationControl.ZoomOut': t('بعّد الخريطة'), 'Map.Title': t('خريطة مكان المحل') } });
      map.current = board; board.touchZoomRotate.disableRotation();
      board.addControl(new libre.AttributionControl({ compact: true }), 'bottom-left');
      board.addControl(new libre.NavigationControl({ showCompass: false }), 'top-left');
      const pick = (point: libre.LngLat) => { const tapped = { lat: Math.round(point.lat * 1e6) / 1e6, lng: Math.round(point.lng * 1e6) / 1e6 }; show(tapped, false); moved.current(tapped); };
      board.on('click', event => pick(event.lngLat));
      // Without a mouse: the arrows move the map, and Enter puts the pin in the middle of it.
      board.getCanvas().addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); pick(board.getCenter()); } });
      board.on('load', () => {
        if (!boundary) return;
        const ink = getComputedStyle(container.current ?? document.body).getPropertyValue('--brand').trim();
        board.addSource('area', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: boundary } });
        board.addLayer({ id: 'area', type: 'line', source: 'area', paint: { 'line-color': ink, 'line-width': 2, 'line-dasharray': [2, 2] } });
        if (!at.current) { const box = new libre.LngLatBounds(); for (const polygon of boundary.type === 'Polygon' ? [boundary.coordinates] : boundary.coordinates) for (const point of polygon[0]) box.extend(point); board.fitBounds(box, { padding: 24, duration: 0 }); }
      });
      if (at.current) show(at.current, false);
    } catch { failed.current(); return; }
    return () => { marker.current?.remove(); marker.current = null; map.current?.remove(); map.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { if (place && (place.lat !== at.current?.lat || place.lng !== at.current?.lng)) show(place, true); }, [place]);
  return <div className="map place-map" ref={container} />;
}
