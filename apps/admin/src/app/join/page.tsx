'use client';
import { useEffect, useState } from 'react';

/** "Join Tayarak" for shops and Riders (Phase 6). Staff call back; nothing here makes an account or asks for documents. */
export default function Join() {
  const [regions, setRegions] = useState<{ id: string; name: string }[]>([]), [kind, setKind] = useState<'SHOP' | 'RIDER'>('SHOP');
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle'), [error, setError] = useState('');
  useEffect(() => { void fetch('/api/join/regions', { credentials: 'omit' }).then(r => r.ok ? r.json() : []).then(setRegions).catch(() => setRegions([])); }, []);
  async function submit(form: HTMLFormElement) {
    const data = new FormData(form);
    setState('busy'); setError('');
    try {
      const response = await fetch('/api/join', { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, regionId: data.get('regionId'), name: String(data.get('name') ?? '').trim(), phone: String(data.get('phone') ?? '').trim(), detail: String(data.get('detail') ?? '').trim(), note: String(data.get('note') ?? '').trim(), website: String(data.get('website') ?? '') }) });
      if (response.ok) { setState('done'); form.reset(); return; }
      setError({ 400: 'راجع البيانات: الاسم ورقم الموبايل مطلوبين.', 404: 'اختار منطقة من القائمة.', 429: 'اتبعت طلبات كتير. جرّب بكرة.' }[response.status] ?? 'حصلت مشكلة. جرّب تاني.');
    } catch { setError('مفيش اتصال. جرّب تاني.'); }
    setState('idle');
  }
  return <main className="portal-main" dir="rtl" lang="ar"><section className="stops-card" style={{ maxWidth: 560, margin: '40px auto' }}>
    <h1>انضم لطيارك</h1>
    <p>عندك محل وعايز توصّل لعملاء أكتر، أو عايز تشتغل مندوب توصيل؟ سيب بياناتك وفريق طيارك هيكلمك.</p>
    {state === 'done' ? <p role="status">وصلنا طلبك. هنكلمك على رقمك قريب.</p> :
    <form onSubmit={e => { e.preventDefault(); void submit(e.currentTarget); }}>
      <fieldset><legend>إنت</legend>
        <label className="check"><input type="radio" name="kind" checked={kind === 'SHOP'} onChange={() => setKind('SHOP')} />صاحب محل</label>
        <label className="check"><input type="radio" name="kind" checked={kind === 'RIDER'} onChange={() => setKind('RIDER')} />مندوب توصيل</label></fieldset>
      <label>المنطقة<select name="regionId" required defaultValue=""><option value="" disabled>اختار</option>{regions.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
      <label>الاسم<input name="name" required maxLength={80} autoComplete="name" /></label>
      <label>رقم الموبايل<input name="phone" type="tel" dir="ltr" required maxLength={20} autoComplete="tel" placeholder="01…" /></label>
      <label>{kind === 'SHOP' ? 'اسم المحل ونوعه' : 'بتوصّل بإيه؟ (عجلة، موتوسيكل، توك توك، عربية)'}<input name="detail" maxLength={120} /></label>
      <label>حاجة عايز تقولها (اختياري)<textarea name="note" maxLength={500} rows={3} /></label>
      <input name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" style={{ position: 'absolute', left: '-9999px' }} />
      <p className="hint">بنستخدم اسمك ورقمك علشان نكلمك بس. <a href="/privacy">سياسة الخصوصية</a>.</p>
      {error && <p role="alert" className="portal-error">{error}</p>}
      <button className="primary" disabled={state === 'busy'}>ابعت</button>
    </form>}
  </section></main>;
}
