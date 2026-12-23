'use client';
/**
 * Where a shop is, without typing a number (owner, 23 December 2026: «يضغط ياخد اللوكيشن الحالي»). One press reads the
 * phone's place once; the map shows it with a pin that a finger, a tap or the arrow keys can move. A rough reading, or
 * one with no map to check it on, is not taken without a look. Someone who is not in the shop taps the map or pastes the
 * place from Google Maps, which is read in the browser. The form gets one hidden value (placeValue); the server checks
 * the region again.
 */
import { useT } from '../l10n/provider';
import dynamic from 'next/dynamic';
import { useEffect, useId, useRef, useState } from 'react';
import { mapProvider } from './basemap.mjs';
import { distanceWords, fromReading, pastedPlace, type Place, placeValue, readingProblem } from './place.mjs';
import { type Boundary, parseBoundaryView } from './region-boundary.mjs';
import { Icon } from './ui';
import { ApiError, type WebSession } from './web-session.mjs';

const PlaceMap = dynamic(() => import('./place-map'), { ssr: false, loading: () => <div className="map place-map" /> });
type State = { place: Place; metres: number | null; sure: boolean };

export default function PlacePicker({ saved = null, name = 'place', opened = false, ...rest }: { session: WebSession; regionId: string; saved?: Place | null; name?: string; opened?: boolean }) {
  const t = useT(), [open, setOpen] = useState(opened || !saved);
  // A saved place takes one line until somebody wants to change it.
  if (!open) return <div className="place-saved wide"><Icon name="map" /><span>{t('مكان المحل محفوظ على الخريطة')}</span><button type="button" onClick={() => setOpen(true)}>{t('غيّر المكان')}</button><input type="hidden" name={name} value="KEEP" /></div>;
  return <Picker saved={saved} name={name} {...rest} />;
}
function Picker({ session, regionId, saved, name }: { session: WebSession; regionId: string; saved: Place | null; name: string }) {
  const t = useT(), title = useId(), staff = session.actor?.role !== 'MERCHANT';
  const [state, setState] = useState<State | null>(null), [inside, setInside] = useState<boolean | null>(null), [reading, setReading] = useState(false), [problem, setProblem] = useState(''), [pasted, setPasted] = useState(''), [away, setAway] = useState(false), [area, setArea] = useState<{ boundary: Boundary | null } | null>(null), [mapFailed, setMapFailed] = useState(false);
  const turn = useRef(0), hasMap = mapProvider() !== 'none' && !mapFailed;
  useEffect(() => () => { turn.current++; }, []);
  // The outline of the region helps staff who place a shop from the office. A shop only learns inside or outside.
  useEffect(() => {
    if (!staff) { setArea({ boundary: null }); return; }
    let live = true;
    session.request(`admin/regions/${encodeURIComponent(regionId)}/boundary`).then(row => { if (live) setArea({ boundary: parseBoundaryView(row).boundary }); }, () => { if (live) setArea({ boundary: null }); });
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
  const here = () => {
    setProblem('');
    if (!window.isSecureContext) { setProblem(t('المتصفح بيدّي المكان للصفحات الآمنة بس (https). افتح البوابة من عنوانها الأصلي.')); return; }
    if (!('geolocation' in navigator)) { setProblem(t('المتصفح ده مبيعرفش ياخد المكان. افتح البوابة من موبايل فيه Chrome أو Safari.')); return; }
    const mine = ++turn.current; setReading(true);
    navigator.geolocation.getCurrentPosition(position => {
      if (mine !== turn.current) return;
      setReading(false);
      try {
        const found = fromReading(position.coords);
        // A rough place needs eyes on a map; without one it is not good enough to save.
        if (!found.sure && !hasMap) { setProblem(t('المكان مش دقيق: ممكن يفرق لحد {distance}. قف جنب الباب أو برّه المحل وجرّب تاني.', { distance: t(distanceWords(found.metres ?? 1000)) })); return; }
        setState({ place: { lat: found.lat, lng: found.lng }, metres: found.metres, sure: found.sure });
      } catch (error) { setProblem(error instanceof ApiError ? t(error.message) : t(readingProblem(2))); }
    }, error => { if (mine !== turn.current) return; setReading(false); setProblem(t(readingProblem(error.code))); }, { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 });
  };
  const paste = () => { try { put(pastedPlace(pasted)); setPasted(''); } catch (error) { setProblem(error instanceof ApiError ? t(error.message) : t('مش فاهمين المكان ده.')); } };
  const words = !state ? '' : inside === false ? t('المكان ده بره حدود المنطقة. حرّك العلامة لمكان المحل. لو المكان صح، الإدارة تراجع حدود المنطقة.')
    : !state.sure ? t('المكان ممكن يفرق لحد {distance}. حرّك العلامة لباب المحل ودوس «العلامة صح»، أو جرّب تاني من برّه.', { distance: t(distanceWords(state.metres ?? 1000)) })
    : state.metres !== null ? t('المكان اتاخد، بفرق أقل من {distance}.', { distance: t(distanceWords(state.metres)) }) : t('المكان اتحدد.');
  const showMap = hasMap && !!area && (!!state || away || !!saved);
  return <section className="place-picker wide" aria-labelledby={title}>
    <h4 id={title}>{t('مكان المحل على الخريطة')}</h4>
    <button type="button" className={state?.sure ? 'place-here outline' : 'place-here primary'} disabled={reading} onClick={here}><Icon name="target" />{reading ? t('بناخد المكان…') : state ? t('خد مكاني تاني') : t('خد مكاني الحالي')}</button>
    {!state && !problem && <p className="small-note">{saved ? t('المكان محفوظ. لو غلط، دوس الزرار وانت واقف في المحل.') : t('دوس الزرار وانت واقف في المحل، ووافق لما المتصفح يسألك على الموقع.')}</p>}
    <div role="status" className="place-status">{words && <p data-tone={inside === false || !state?.sure ? 'warning' : 'success'}><Icon name={inside === false || !state?.sure ? 'map' : 'check'} />{words}</p>}</div>
    {problem && <p role="alert" className="portal-error">{problem}</p>}
    {showMap && <><PlaceMap place={place ?? saved} near={saved} boundary={area!.boundary} onMove={put} onFail={() => setMapFailed(true)} />
      <p className="small-note">{t('العلامة لازم تبقى على باب المحل. اسحبها، أو دوس على المكان الصح في الخريطة.')}</p></>}
    {state && !state.sure && inside !== false && <button type="button" onClick={() => setState({ ...state, sure: true })}><Icon name="tick" />{t('العلامة صح')}</button>}
    <details onToggle={event => setAway(event.currentTarget.open)}><summary>{t('أنا مش في المحل')}</summary>
      {hasMap && <p className="small-note">{t('دوس على مكان المحل في الخريطة، أو الصق مكانه من خرايط جوجل.')}</p>}
      <div className="button-row"><label>{t('المكان من خرايط جوجل')}<input value={pasted} dir="ltr" maxLength={2000} autoComplete="off" onChange={event => { setPasted(event.target.value); }} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); if (pasted.trim()) paste(); } }} /></label><button type="button" disabled={!pasted.trim()} onClick={paste}>{t('حط العلامة')}</button></div>
      <p className="small-note">{t('في خرايط جوجل دوس مطوّل على المحل، وانسخ الرقمين اللي بيظهروا فوق.')}</p></details>
    <input type="hidden" name={name} value={placeValue({ place, sure: !!state?.sure, inside, saved: !!saved })} /></section>;
}
