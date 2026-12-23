'use client';
import { msg } from '../l10n/text.mjs';
import { useT } from '../l10n/provider';
import { type FormEvent, type ReactNode, useState } from 'react';
import { type Actor, ApiError, phoneNumber, type WebSession } from './web-session.mjs';

type Mode = 'LOGIN' | 'SECOND' | 'ACTIVATE' | 'FORGOT' | 'CODE' | 'RESET';
type Sent = { challengeId: string };
const PhoneField = () => {
  const t = useT();
  return <label>{t('رقم الموبايل')}<input name="phone" type="tel" inputMode="tel" dir="ltr" placeholder="01…" autoComplete="username" required /></label>;
};
/** The server refuses these too, but there the answer reads as a wrong code (identity/password-policy.ts). */
const hidden = /[\u0000-\u001f\u007f\u00a0\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/;
export const NewPassword = ({ name = 'password', label = msg('كلمة المرور الجديدة') }: { name?: string; label?: string }) => {
  const t = useT();
  return <label>{t(label)}<input name={name} type="password" autoComplete="new-password" minLength={15} maxLength={128} required onChange={event => { const typed = event.currentTarget.value; event.currentTarget.setCustomValidity(typed !== typed.trim() ? t('كلمة المرور فيها مسافة في الأول أو الآخر. امسحها.') : hidden.test(typed) ? t('كلمة المرور فيها حرف مش ظاهر. اكتبها بإيدك من غير نسخ.') : ''); }} /><small>{t('15 حرف أو أكتر. جملة من كام كلمة أسهل في الحفظ.')}</small></label>;
};
export const CodeField = ({ label, hint }: { label: string; hint?: string }) => <label>{label}<input name="code" dir="ltr" inputMode="text" autoComplete="one-time-code" autoCapitalize="characters" maxLength={20} required autoFocus />{hint && <small>{hint}</small>}</label>;

/** Every way into the portal. Accounts are made by staff, so there is no sign-up here. */
export default function SignIn({ title, session, roles, onActor }: { title: string; session: WebSession; roles: string[]; onActor: (actor: Actor) => void }) {
  const t = useT();
  const [mode, setMode] = useState<Mode>('LOGIN'), [busy, setBusy] = useState(false), [error, setError] = useState(''), [done, setDone] = useState('');
  const [sent, setSent] = useState<Sent | null>(null), [ticket, setTicket] = useState('');
  const go = (next: Mode, message = '') => { setMode(next); setError(''); setDone(message); };
  const submit = (action: (value: (name: string) => string) => Promise<void>) => async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); if (busy) return;
    const form = event.currentTarget, values = new FormData(form); setBusy(true); setError(''); setDone('');
    try { await action(name => String(values.get(name) ?? '')); form.reset(); } catch (problem) { setError(problem instanceof ApiError ? problem.message : t('حصلت مشكلة. جرّب تاني.')); } finally { setBusy(false); }
  };
  const open = (path: string, body: Record<string, unknown>) => session.request<never>(path, { method: 'POST', body, public: true });
  /** A refused code is the usual mistake here, so it gets its own words. */
  const explain = async <T,>(action: Promise<T>, texts: Record<number, string>) => { try { return await action; } catch (problem) { if (problem instanceof ApiError && texts[problem.status]) throw new ApiError(problem.status, texts[problem.status]); throw problem; } };
  const card = (heading: string, text: string, fields: ReactNode, button: string, action: (value: (name: string) => string) => Promise<void>, links: ReactNode) => <form key={mode} className="login-card" onSubmit={submit(action)}>
    <p className="eyebrow">{t(title)}</p><h1>{heading}</h1><p>{text}</p>{done && <p role="status" className="portal-success">{t(done)}</p>}{fields}{error && <p role="alert" className="portal-error">{t(error)}</p>}
    <button className="primary" disabled={busy}>{busy ? t('ثواني…') : button}</button><div className="login-links">{links}</div></form>;
  const back = <button type="button" disabled={busy} onClick={() => go('LOGIN')}>{t('رجوع لتسجيل الدخول')}</button>;

  if (mode === 'SECOND') return card(t('الخطوة التانية'), t('افتح تطبيق المصادقة على موبايلك واكتب الكود اللي ظاهر قدام طيارك.'), <CodeField label={t('الكود')} hint={t('الموبايل مش معاك؟ اكتب كود من أكواد الطوارئ.')} />, t('دخول'), async value => { const actor = await session.finishLogin(value('code').trim(), roles); onActor(actor); }, back);
  if (mode === 'ACTIVATE') return card(t('تفعيل الحساب'), t('اكتب الكود اللي أخدته من الإدارة، واختار كلمة مرور ماحدش غيرك يعرفها.'), <><PhoneField /><CodeField label={t('كود التفعيل')} /><NewPassword /></>, t('تفعيل الحساب'), async value => {
    await explain(open('auth/activate', { phone: phoneNumber(value('phone')), code: value('code').trim(), password: value('password') }), { 400: t('الكود أو الرقم غلط، أو الكود خلص وقته. اطلب كود جديد من الإدارة.') }); go('LOGIN', t('الحساب اتفعّل. سجّل دخولك بكلمة المرور الجديدة.'));
  }, back);
  if (mode === 'FORGOT') return card(t('نسيت كلمة المرور'), t('اكتب رقم الموبايل، وهنبعت كود على الإيميل اللي على حساب المحل. لو الحساب معلهوش إيميل، اطلب كود تفعيل من الإدارة. موظفين الإدارة بياخدوا كود جديد من مديرهم.'), <PhoneField />, t('إرسال الكود'), async value => {
    setSent(await explain(open('auth/recovery/code', { phone: phoneNumber(value('phone')) }), { 429: t('اتبعت أكواد قريب. استنى دقيقة وجرّب، ولو لسه كده جرّب بعد ساعة.'), 503: t('الأكواد بالإيميل مش مفعّلة. اطلب كود تفعيل من الإدارة.') })); go('CODE');
  }, back);
  if (mode === 'CODE') return card(t('اكتب الكود'), t('لو الرقم عليه حساب وعليه إيميل، الكود وصل على الإيميل. الكود 6 أرقام وصالح 10 دقايق.'), <CodeField label={t('الكود')} />, t('تأكيد الكود'), async value => {
    const result = await explain(open('auth/code/verify', { challengeId: sent?.challengeId, code: value('code').trim() }) as Promise<{ ticket: string }>, { 400: t('الكود غلط أو خلص وقته.') }); setTicket(result.ticket); setSent(null); go('RESET');
  }, back);
  if (mode === 'RESET') return card(t('كلمة مرور جديدة'), t('هتخرج من كل الأجهزة، وتدخل بالكلمة الجديدة.'), <NewPassword />, t('حفظ'), async value => {
    await explain(open('auth/recovery', { ticket, password: value('password') }), { 400: t('الخطوة خلص وقتها. ابدأ من الأول.'), 409: t('الحساب ده مش بيترجع بالموبايل. كلّم الإدارة.') }); setTicket(''); go('LOGIN', t('كلمة المرور اتغيرت. سجّل دخولك بيها.'));
  }, back);
  return card(t('تسجيل الدخول'), t('استخدم الحساب اللي جهّزه لك مسؤول الخدمة.'), <><PhoneField /><label>{t('كلمة المرور')}<input name="password" type="password" autoComplete="current-password" minLength={15} maxLength={128} required /></label></>, t('تسجيل الدخول'), async value => {
    const actor = await session.login(phoneNumber(value('phone')), value('password'), roles); if (actor) onActor(actor); else go('SECOND');
  }, <><button type="button" disabled={busy} onClick={() => go('ACTIVATE')}>{t('معايا كود تفعيل')}</button><button type="button" disabled={busy} onClick={() => go('FORGOT')}>{t('نسيت كلمة المرور')}</button></>);
}
