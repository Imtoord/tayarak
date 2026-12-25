'use client';
import Preferences from '../../l10n/preferences';
import { useT } from '../../l10n/provider';
import { useState } from 'react';
import { SendButton } from '../page-ready';
import { Select } from '../select';
import { phoneNumber, timeLimit } from '../web-session.mjs';
import { supportEmails } from '../legal-text.mjs';

/**
 * Account deletion on the web (roadmap F5e). Google Play asks for a web link as well as the in-app button. Customers and
 * Riders sign in here with their phone and password; the API removes their personal details and keeps only a
 * pseudonymous ID on orders and money records (docs/production/PRIVACY.md).
 */
export default function DeleteAccount() {
  const t = useT();
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle'), [error, setError] = useState(''), [unsure, setUnsure] = useState<string[]>([]);
  async function submit(form: HTMLFormElement) {
    const data = new FormData(form); let phone = '';
    if (data.get('confirm') !== 'on') { setError(t('أكّد إنك عايز تمسح الحساب.')); return; }
    // A foreign number may come without its +.
    try { const typed = String(data.get('phone') ?? ''); phone = phoneNumber(/^[2-9][\d\s-]{7,}$/.test(typed.trim()) ? `+${typed}` : typed); } catch { setError(t('رقم الموبايل مش مظبوط. اكتبه زي 01012345678.')); return; }
    if (navigator.onLine === false) { setError(t('مفيش اتصال. جرّب تاني.')); return; } // Nothing was sent.
    setState('busy'); setError('');
    // Without an answer this account may be gone, and the service then answers its next try like a wrong password.
    const account = `${data.get('role')} ${phone}`, lost = () => { setUnsure(all => [...all, account]); setError(t('الرد ماوصلش، وممكن يكون الحساب اتمسح. جرّب تدخل بيه من التطبيق: لو فتح يبقى لسه ما اتمسحش.')); };
    try {
      const response = await fetch('/api/auth/account/deletion-by-password', { method: 'POST', signal: timeLimit(12000), headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone, password: data.get('password'), role: data.get('role'), confirm: 'DELETE' }) });
      if (response.status === 204) { setState('done'); form.reset(); return; }
      if (response.status === 502 || response.status === 504) lost(); // The gateway had no answer either.
      else setError({ 401: unsure.includes(account) ? t('الحساب اتمسح من المرة اللي فاتت، أو رقم الموبايل أو كلمة المرور غلط.') : t('رقم الموبايل أو كلمة المرور غلط.'), 403: t('الحساب ده بيتقفل من الإدارة. كلّم الدعم.'), 409: t('لسه عندك طلبات مفتوحة أو فلوس مع طيارك. خلّصها الأول.'), 429: t('محاولات كتير. استنى شوية.') }[response.status] ?? t('حصلت مشكلة. جرّب تاني.'));
      if (response.status === 403 || response.status === 409) setUnsure(all => all.filter(one => one !== account)); // It is still there.
    } catch { lost(); }
    setState('idle');
  }
  return <main className="portal-main"><section className="stops-card public-card"><Preferences />
    <h1>{t('امسح حسابك في طيارك')}</h1>
    <p>{t('ده للعملاء والمندوبين. تقدر كمان تمسحه من التطبيق: «حسابي» ← «امسح حسابي».')}</p>
    <ul>
      <li>{t('بنمسح اسمك ورقم موبايلك وعناوينك وسلتك، ومش هتقدر تدخل بالحساب تاني.')}</li>
      <li>{t('الطلبات القديمة وحركات الفلوس بتفضل من غير اسمك أو رقمك، للمدة اللي القانون والمحاسبة محتاجينها.')}</li>
      <li>{t('لو عندك طلب مفتوح أو فلوس مع طيارك، لازم تخلّصهم الأول.')}</li>
    </ul>
    {state === 'done' ? <p role="status" className="portal-success">{t('اتمسح حسابك.')}</p> :
      <form onSubmit={event => { event.preventDefault(); void submit(event.currentTarget); }}>
        {/* One number may hold a customer and a Rider account: the person says which one goes. */}
        <label>{t('الحساب')}<Select name="role" required defaultValue=""><option value="" disabled>{t('اختار الحساب')}</option><option value="CUSTOMER">{t('حساب العميل')}</option><option value="RIDER">{t('حساب المندوب')}</option></Select></label>
        <label>{t('رقم الموبايل')}<input name="phone" type="tel" dir="ltr" autoComplete="tel" required /></label>
        <label>{t('كلمة المرور')}<input name="password" type="password" autoComplete="current-password" required minLength={8} maxLength={128} /></label>
        <p className="small-note">{t('عملت حسابك بجوجل ومالوش كلمة مرور؟ امسحه من التطبيق، أو اعمل كلمة مرور الأول من «نسيت كلمة المرور» في التطبيق. لو التطبيق مش معاك، ابعتلنا على {emails}.', { emails: supportEmails })}</p>
        <label className="check"><input type="checkbox" name="confirm" />{t('أنا فاهم إن الحساب هيتمسح نهائي')}</label>
        {error && <p role="alert" className="portal-error">{t(error)}</p>}
        <SendButton busy={state === 'busy'}>{t('امسح الحساب')}</SendButton>
      </form>}
    <p className="small-note">{t('محتاج مساعدة؟ كلّم دعم طيارك من التطبيق.')}</p>
  </section></main>;
}
