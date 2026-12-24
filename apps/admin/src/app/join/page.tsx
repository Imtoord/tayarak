'use client';
import Preferences from '../../l10n/preferences';
import { useT } from '../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import { msg } from '../../l10n/text.mjs';
import { SendButton, usePageReady } from '../page-ready';
import { Select } from '../select';
import { isLate, timeLimit } from '../web-session.mjs';

/** Sent as the same words the staff's list of requests reads. */
const vehicles: Record<string, string> = { MOTORCYCLE: msg('موتوسيكل'), BICYCLE: msg('عجلة'), TUKTUK: msg('توك توك'), CAR: msg('عربية') };
/** "Join Tayarak" for shops and Riders (Phase 6). Staff call back; nothing here makes an account or asks for documents. */
export default function Join() {
  const t = useT(), ready = usePageReady();
  const [regions, setRegions] = useState<{ id: string; name: string }[]>([]), [lost, setLost] = useState(false), [kind, setKind] = useState<'SHOP' | 'RIDER'>('SHOP');
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle'), [error, setError] = useState('');
  // Without this list the form cannot be sent, so a lost one is said and asked for again.
  const load = useCallback(() => { setLost(false); void fetch('/api/join/regions', { credentials: 'omit', signal: timeLimit(12000) }).then(r => r.ok ? r.json() : Promise.reject(new Error(`status ${r.status}`))).then(setRegions).catch(() => setLost(true)); }, []);
  useEffect(load, [load]);
  async function submit(form: HTMLFormElement) {
    const data = new FormData(form);
    setState('busy'); setError('');
    // The same form sent twice is one request (join-requests.ts), so after a lost answer it is safe to send it again.
    try {
      const response = await fetch('/api/join', { method: 'POST', credentials: 'omit', signal: timeLimit(12000), headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, regionId: data.get('regionId'), name: String(data.get('name') ?? '').trim(), phone: String(data.get('phone') ?? '').trim(), detail: String(data.get('detail') ?? '').trim(), note: String(data.get('note') ?? '').trim(), website: String(data.get('website') ?? '') }) });
      if (response.ok) { setState('done'); form.reset(); return; }
      setError({ 400: t('راجع البيانات: الاسم ورقم الموبايل مطلوبين.'), 404: t('اختار منطقة من القائمة.'), 429: t('اتبعت طلبات كتير. جرّب بكرة.') }[response.status] ?? t('حصلت مشكلة. جرّب تاني.'));
    } catch (problem) { setError(isLate(problem) ? t('الرد اتأخر. ابعت تاني، ولو طلبك كان وصل مش هيتسجّل مرتين.') : t('مفيش اتصال. جرّب تاني.')); }
    setState('idle');
  }
  return <main className="portal-main"><section className="stops-card public-card"><Preferences />
    <h1>{t('انضم لطيارك')}</h1>
    <p>{t('عندك محل وعايز توصّل لعملاء أكتر، أو عايز تشتغل مندوب توصيل؟ سيب بياناتك وفريق طيارك هيكلمك.')}</p>
    {state === 'done' ? <p role="status" className="portal-success">{t('وصلنا طلبك. هنكلمك على رقمك قريب.')}</p> :
    <form onSubmit={e => { e.preventDefault(); void submit(e.currentTarget); }}>
      <fieldset className="choice-pair" disabled={!ready}><legend>{t('إنت')}</legend>
        <label className="check"><input type="radio" name="kind" checked={kind === 'SHOP'} onChange={() => setKind('SHOP')} />{t('صاحب محل')}</label>
        <label className="check"><input type="radio" name="kind" checked={kind === 'RIDER'} onChange={() => setKind('RIDER')} />{t('مندوب توصيل')}</label></fieldset>
      <label>{t('المنطقة')}<Select name="regionId" required defaultValue=""><option value="" disabled>{t('اختار')}</option>{regions.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></label>
      {lost && <p role="alert" className="portal-error">{t('قايمة المناطق ماوصلتش.')} <button type="button" onClick={load}>{t('جرّب تاني')}</button></p>}
      <label>{t('الاسم')}<input name="name" required maxLength={80} autoComplete="name" /></label>
      <label>{t('رقم الموبايل')}<input name="phone" type="tel" dir="ltr" required maxLength={20} autoComplete="tel" placeholder="01…" /></label>
      {kind === 'SHOP' ? <label key="shop">{t('اسم المحل ونوعه')}<input name="detail" maxLength={120} /></label>
        : <label key="rider">{t('بتوصّل بإيه؟')}<Select name="detail" required defaultValue=""><option value="" disabled>{t('اختار')}</option>{Object.entries(vehicles).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</Select></label>}
      <label>{t('حاجة عايز تقولها (اختياري)')}<textarea name="note" maxLength={500} rows={3} /></label>
      <input name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" style={{ position: 'absolute', insetInlineStart: 0, width: 1, height: 1, opacity: 0, overflow: 'hidden', clipPath: 'inset(50%)', pointerEvents: 'none' }} />
      <p className="hint">{t('بنستخدم اسمك ورقمك علشان نكلمك بس.')} <a href="/privacy">{t('سياسة الخصوصية')}</a>.</p>
      {error && <p role="alert" className="portal-error">{t(error)}</p>}
      <SendButton busy={state === 'busy'}>{t('ابعت')}</SendButton>
    </form>}
  </section></main>;
}
