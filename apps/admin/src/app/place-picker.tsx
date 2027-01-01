'use client';
/**
 * Where a shop is, without typing a number. The map comes first, open on the region: the person taps the shop and the
 * pin stands there (owner, 1 January 2027: «يختار موقعه ع الخريطه»), then a finger, another tap or the arrow keys move
 * it. Someone who has the place in Google Maps pastes it, which is read in the browser. A shop that places itself may
 * also use the phone's place, read once (owner, 23 December 2026); staff sit in an office, so they see that only when
 * there is no map. A rough reading is taken only after a look at the map. The form gets one hidden value (placeValue);
 * the server checks the region again.
 */
import { useT } from '../l10n/provider';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { mapProvider } from './basemap.mjs';
import type PlaceMap from './place-map';
import { distanceWords, fromReading, pastedPlace, type Place, type PlaceKind, placeText, placeValue, readingProblem } from './place.mjs';
import { type Boundary, parseBoundaryView } from './region-boundary.mjs';
import { Icon } from './ui';
import { ApiError, type WebSession } from './web-session.mjs';

type State = { place: Place; metres: number | null; sure: boolean };
/** The words of the picker, about a shop or about a clinic. */
function useWords(kind?: PlaceKind) { const t = useT(); return useCallback((text: string, args?: Parameters<typeof t>[1]) => t(placeText(text, kind), args), [t, kind]); }

export default function PlacePicker({ saved = null, name = 'place', opened = false, ...rest }: { session: WebSession; regionId: string; saved?: Place | null; near?: Place | null; name?: string; opened?: boolean; kind?: PlaceKind }) {
  const t = useWords(rest.kind), [open, setOpen] = useState(opened || !saved);
  // A saved place takes one line until somebody wants to change it.
  if (!open) return <div className="place-saved wide"><Icon name="map" /><span>{t('مكان المحل محفوظ على الخريطة')}</span><button type="button" onClick={() => setOpen(true)}>{t('غيّر المكان')}</button><input type="hidden" name={name} value="KEEP" /></div>;
  return <Picker saved={saved} name={name} {...rest} />;
}
function Picker({ session, regionId, saved, near = null, name, kind }: { session: WebSession; regionId: string; saved: Place | null; near?: Place | null; name: string; kind?: PlaceKind }) {
  const t = useWords(kind), title = useId(), staff = session.actor?.role !== 'MERCHANT';
  const [state, setState] = useState<State | null>(null), [inside, setInside] = useState<boolean | null>(null), [reading, setReading] = useState(false), [problem, setProblem] = useState(''), [pasted, setPasted] = useState(''), [area, setArea] = useState<{ boundary: Boundary | null } | null>(null), [mapFailed, setMapFailed] = useState(false);
  // The code of the map comes by itself. Without it the picker works as if there were no map, and one press asks again.
  const [StreetMap, setStreetMap] = useState<typeof PlaceMap | null>(null), [missing, setMissing] = useState(false);
  const turn = useRef(0), lastSure = useRef<State | null>(null), hasMap = mapProvider() !== 'none' && !mapFailed && !missing;
  useEffect(() => () => { turn.current++; }, []);
  // The outline of the region helps staff who place a shop from the office. A shop only learns inside or outside. The map
  // is shown without an outline too.
  useEffect(() => {
    if (!staff) { setArea({ boundary: null }); return; }
    let live = true;
    session.request(`admin/regions/${encodeURIComponent(regionId)}/boundary`).then(row => parseBoundaryView(row).boundary).catch(() => null).then(boundary => { if (live) setArea({ boundary }); });
    return () => { live = false; };
  }, [session, regionId, staff]);
  const place = state?.place ?? null;
  useEffect(() => {
    setInside(null); if (!place) return;
    let live = true;
    // No answer is not a refusal: the server looks again when the form is saved.
    const wait = setTimeout(() => { session.request<{ inside: boolean }>(`regions/${encodeURIComponent(regionId)}/covers?lat=${place.lat}&lng=${place.lng}`).then(row => { if (live) setInside(row.inside === false ? false : true); }, () => {}); }, 250);
    return () => { live = false; clearTimeout(wait); };
  }, [session, regionId, place]);
  const put = (next: Place) => { turn.current++; setReading(false); setProblem(''); setState({ place: next, metres: null, sure: true }); };
  // A rough place needs eyes on a map. Without one it is not good enough to save, and the last sure place stays.
  useLayoutEffect(() => {
    if (!state || state.sure) { lastSure.current = state; return; }
    if (hasMap) return;
    setState(lastSure.current); setProblem(t('المكان مش دقيق: ممكن يفرق لحد {distance}. قف جنب الباب أو برّه المحل وجرّب تاني.', { distance: t(distanceWords(state.metres ?? 1000)) }));
  }, [state, hasMap, t]);
  const here = () => {
    setProblem(''); setMissing(false);
    if (!window.isSecureContext) { setProblem(t('المتصفح بيدّي المكان للصفحات الآمنة بس (https). افتح البوابة من عنوانها الأصلي.')); return; }
    if (!('geolocation' in navigator)) { setProblem(t('المتصفح ده مبيعرفش ياخد المكان. افتح البوابة من موبايل فيه Chrome أو Safari.')); return; }
    const mine = ++turn.current; setReading(true);
    navigator.geolocation.getCurrentPosition(position => {
      if (mine !== turn.current) return;
      setReading(false);
      try {
        const found = fromReading(position.coords);
        setState({ place: { lat: found.lat, lng: found.lng }, metres: found.metres, sure: found.sure });
      } catch (error) { setProblem(error instanceof ApiError ? t(error.message) : t(readingProblem(2))); }
    }, error => { if (mine !== turn.current) return; setReading(false); setProblem(t(readingProblem(error.code))); }, { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 });
  };
  const paste = () => { try { put(pastedPlace(pasted)); setPasted(''); } catch (error) { setProblem(error instanceof ApiError ? t(error.message) : t('مش فاهمين المكان ده.')); } };
  const words = !state ? '' : inside === false ? t('المكان ده بره حدود المنطقة. حرّك العلامة لمكان المحل. لو المكان صح، الإدارة تراجع حدود المنطقة.')
    : !state.sure ? t('المكان ممكن يفرق لحد {distance}. حرّك العلامة لباب المحل ودوس «العلامة صح»، أو جرّب تاني من برّه.', { distance: t(distanceWords(state.metres ?? 1000)) })
    : state.metres !== null ? t('المكان اتاخد، بفرق أقل من {distance}.', { distance: t(distanceWords(state.metres)) }) : t('المكان اتحدد.');
  const showMap = hasMap && !!area;
  useEffect(() => {
    if (!showMap || StreetMap) return;
    let live = true;
    import('./place-map').then(code => { if (live) setStreetMap(() => code.default); }, () => { if (live) setMissing(true); });
    return () => { live = false; };
  }, [showMap, StreetMap]);
  return <section className="place-picker wide" aria-labelledby={title}>
    <h4 id={title}>{t('مكان المحل على الخريطة')}</h4>
    {hasMap && <p className="small-note">{saved ? t('العلامة على المكان المحفوظ. لو غلط، دوس على المكان الصح.') : t('دوس على مكان المحل في الخريطة، والعلامة هتقف عليه.')}<span className="visually-hidden"> {t('بالكيبورد: حرّك الخريطة بالأسهم، وEnter يحط العلامة في نصها.')}</span></p>}
    {hasMap && (showMap && StreetMap ? <StreetMap place={place ?? saved} near={saved ?? near} boundary={area!.boundary} onMove={put} onFail={() => setMapFailed(true)} say={t} /> : <div className="map place-map" />)}
    {!hasMap && <div role="status" className="place-status"><p data-tone="warning"><Icon name="map" />{missing ? t('الخريطة ماحمّلتش. راجع النت وجرّب تاني.') : t('الخريطة مش شغالة على الجهاز ده. خد مكانك الحالي، أو الصق المكان من خرايط جوجل.')}</p></div>}
    {missing && <button type="button" onClick={() => setMissing(false)}><Icon name="refresh" />{t('حمّل الخريطة تاني')}</button>}
    <div role="status" className="place-status">{words && <p data-tone={inside === false || !state?.sure ? 'warning' : 'success'}><Icon name={inside === false || !state?.sure ? 'map' : 'check'} />{words}</p>}</div>
    {problem && <p role="alert" className="portal-error">{problem}</p>}
    {hasMap && state && <p className="small-note">{t('العلامة لازم تبقى على باب المحل. اسحبها، أو دوس على المكان الصح في الخريطة.')}</p>}
    {state && !state.sure && StreetMap && inside !== false && <button type="button" onClick={() => setState({ ...state, sure: true })}><Icon name="tick" />{t('العلامة صح')}</button>}
    {(!staff || !hasMap) && <button type="button" disabled={reading} onClick={here}><Icon name="target" />{reading ? t('بناخد المكان…') : state ? t('خد مكاني تاني') : t('خد مكاني الحالي')}</button>}
    <details><summary>{t('معايا المكان من خرايط جوجل')}</summary>
      <div className="button-row"><label>{t('المكان من خرايط جوجل')}<input value={pasted} dir="ltr" maxLength={2000} autoComplete="off" onChange={event => { setPasted(event.target.value); }} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); if (pasted.trim()) paste(); } }} /></label><button type="button" disabled={!pasted.trim()} onClick={paste}>{t('حط العلامة')}</button></div>
      <p className="small-note">{t('في خرايط جوجل دوس مطوّل على المحل، وانسخ الرقمين اللي بيظهروا فوق.')}</p></details>
    <input type="hidden" name={name} value={placeValue({ place, sure: !!state?.sure, inside, saved: !!saved })} /></section>;
}
