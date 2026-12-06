'use client';
import { useState } from 'react';

/**
 * Account deletion on the web (roadmap F5e). Google Play asks for a web link as well as the in-app button. Customers and
 * Riders sign in here with their phone and password; the API removes their personal details and keeps only a
 * pseudonymous ID on orders and money records (docs/production/PRIVACY.md).
 */
export default function DeleteAccount() {
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle'), [error, setError] = useState('');
  async function submit(form: HTMLFormElement) {
    const data = new FormData(form), digits = String(data.get('phone') ?? '').replace(/\D/g, '');
    const phone = digits.startsWith('20') ? `+${digits}` : digits.startsWith('0') ? `+2${digits}` : `+${digits}`;
    if (data.get('confirm') !== 'on') { setError('أكّد إنك عايز تمسح الحساب.'); return; }
    setState('busy'); setError('');
    try {
      const response = await fetch('/api/auth/account/deletion-by-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone, password: data.get('password'), confirm: 'DELETE' }) });
      if (response.status === 204) { setState('done'); form.reset(); return; }
      setError({ 401: 'رقم الموبايل أو كلمة المرور غلط.', 403: 'الحساب ده بيتقفل من الإدارة. كلّم الدعم.', 409: 'لسه عندك طلبات مفتوحة أو فلوس مع طيارك. خلّصها الأول.', 429: 'محاولات كتير. استنى شوية.' }[response.status] ?? 'حصلت مشكلة. جرّب تاني.');
    } catch { setError('مفيش اتصال. جرّب تاني.'); }
    setState('idle');
  }
  return <main className="portal-main" dir="rtl" lang="ar"><section className="stops-card" style={{ maxWidth: 520, margin: '40px auto' }}>
    <h1>امسح حسابك في طيارك</h1>
    <p>ده للعملاء والمندوبين. تقدر كمان تمسحه من التطبيق: «حسابي» ← «امسح حسابي».</p>
    <ul>
      <li>بنمسح اسمك ورقم موبايلك وعناوينك وسلتك، ومش هتقدر تدخل بالحساب تاني.</li>
      <li>الطلبات القديمة وحركات الفلوس بتفضل من غير اسمك أو رقمك، للمدة اللي القانون والمحاسبة محتاجينها.</li>
      <li>لو عندك طلب مفتوح أو فلوس مع طيارك، لازم تخلّصهم الأول.</li>
    </ul>
    {state === 'done' ? <p role="status">اتمسح حسابك.</p> :
      <form onSubmit={event => { event.preventDefault(); void submit(event.currentTarget); }}>
        <label>رقم الموبايل<input name="phone" type="tel" dir="ltr" autoComplete="tel" required /></label>
        <label>كلمة المرور<input name="password" type="password" autoComplete="current-password" required minLength={15} /></label>
        <label className="check"><input type="checkbox" name="confirm" />أنا فاهم إن الحساب هيتمسح نهائي</label>
        {error && <p role="alert" className="portal-error">{error}</p>}
        <button className="primary" disabled={state === 'busy'}>امسح الحساب</button>
      </form>}
    <p className="small-note">محتاج مساعدة؟ كلّم دعم طيارك من التطبيق.</p>
  </section></main>;
}
