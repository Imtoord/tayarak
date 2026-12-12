'use client';
import { msg } from '../l10n/text.mjs';
import { useT } from '../l10n/provider';
import { type FormEvent, useState } from 'react';
import { usePortalTask } from './portal-task';
import { qrPath } from './qr.mjs';
import { CodeField } from './sign-in';
import { ApiError, type WebSession } from './web-session.mjs';

export type Mfa = { available: boolean; required: boolean; enabled: boolean; recoveryCodesLeft: number };
const PasswordField = () => {
  const t = useT();
  return <label>{t('كلمة المرور الحالية')}<input name="password" type="password" autoComplete="current-password" minLength={15} maxLength={128} required /></label>;
};
const send = <T,>(session: WebSession, path: string, body: Record<string, unknown>) => session.request<T>(path, { method: 'POST', body }).catch(problem => { throw problem instanceof ApiError && problem.status === 400 ? new ApiError(400, msg('كلمة المرور أو الكود غلط.')) : problem; });

/** Shown once. The service keeps only a one-way copy, so nobody can show them again. */
function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const t = useT();
  const [kept, setKept] = useState(false);
  return <section className="panel" role="status"><h3>{t('احفظ أكواد الطوارئ دلوقتي')}</h3><p>{t('كل كود بيدخّلك مرة واحدة لو موبايلك ضاع. مش هتظهر تاني.')}</p>
    <ul className="recovery-codes" dir="ltr">{codes.map(code => <li key={code}><code>{code}</code></li>)}</ul>
    <div className="button-row"><button type="button" onClick={() => void navigator.clipboard?.writeText(codes.join('\n'))}>{t('نسخ الأكواد')}</button></div>
    <label className="check"><input type="checkbox" checked={kept} onChange={event => setKept(event.target.checked)} />{t('حفظتها في مكان آمن غير الموبايل ده.')}</label>
    <button className="primary" disabled={!kept} onClick={onDone}>{t('تمام')}</button></section>;
}

export default function SecondStep({ session, expired, mfa, onChange }: { session: WebSession; expired: () => void; mfa: Mfa; onChange: () => void }) {
  const t = useT();
  const { busy, error, run } = usePortalTask(expired);
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null), [codes, setCodes] = useState<string[] | null>(null), [task, setTask] = useState<'' | 'CODES' | 'OFF'>('');
  const submit = (action: (value: (name: string) => string) => Promise<void>) => (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); const form = event.currentTarget, values = new FormData(form); void run(async () => { await action(name => String(values.get(name) ?? '')); form.reset(); }); };
  if (codes) return <RecoveryCodes codes={codes} onDone={() => { setCodes(null); onChange(); }} />;
  const problem = error && <p role="alert" className="portal-error">{t(error)}</p>;
  if (!mfa.enabled) {
    const qr = setup && qrPath(setup.uri);
    return <section className="panel"><h3>{t('الدخول بخطوتين')}</h3><p>{t('بعد كلمة المرور بتكتب كود من موبايلك. لو حد عرف كلمة مرورك، مش هيقدر يدخل.')}</p>
      {!setup ? <form className="edit-form" onSubmit={submit(async value => setSetup(await send(session, 'auth/mfa/start', { password: value('password') })))}><PasswordField />{problem}<button className="primary" disabled={busy}>{t('ابدأ التفعيل')}</button></form>
        : <form className="edit-form" onSubmit={submit(async value => { const result = await send<{ recoveryCodes: string[] }>(session, 'auth/mfa/confirm', { code: value('code').trim() }); setSetup(null); setCodes(result.recoveryCodes); })}>
          <ol className="setup-steps"><li>{t('نزّل تطبيق مصادقة على موبايلك، زي Google Authenticator أو Microsoft Authenticator.')}</li><li>{t('صوّر المربع ده من التطبيق.')}</li></ol>
          {qr && <svg className="qr" viewBox={`0 0 ${qr.size} ${qr.size}`} role="img" aria-label={t('كود QR لتطبيق المصادقة')} shapeRendering="crispEdges"><rect width={qr.size} height={qr.size} fill="#fff" /><path d={qr.path} fill="#000" /></svg>}
          <p>{t('مش قادر تصوّره؟ اكتب المفتاح ده في التطبيق:')} <code dir="ltr" className="secret">{setup.secret.match(/.{4}/g)?.join(' ')}</code></p>
          <CodeField label={t('الكود اللي ظهر في التطبيق')} />{problem}<div className="button-row"><button className="primary" disabled={busy}>{t('تفعيل')}</button><button type="button" disabled={busy} onClick={() => setSetup(null)}>{t('رجوع')}</button></div></form>}</section>;
  }
  return <section className="panel"><h3>{t('الدخول بخطوتين شغال')}</h3><p>{t('باقي معاك {count} من أكواد الطوارئ.', { count: mfa.recoveryCodesLeft })}{mfa.recoveryCodesLeft < 3 && ` ${t('اعمل أكواد جديدة قبل ما يخلصوا.')}`}</p>
    {!task ? <div className="button-row"><button disabled={busy} onClick={() => setTask('CODES')}>{t('أكواد طوارئ جديدة')}</button>{!mfa.required && <button className="danger" disabled={busy} onClick={() => setTask('OFF')}>{t('قفل الدخول بخطوتين')}</button>}</div>
      : <form className="edit-form" onSubmit={submit(async value => { const body = { password: value('password'), code: value('code').trim() }; if (task === 'CODES') setCodes((await send<{ recoveryCodes: string[] }>(session, 'auth/mfa/recovery-codes', body)).recoveryCodes); else { await send(session, 'auth/mfa/disable', body); onChange(); } setTask(''); })}>
        <h4>{task === 'CODES' ? t('الأكواد القديمة هتبطل') : t('حسابك هيبقى بكلمة المرور بس')}</h4><PasswordField /><CodeField label={t('كود من التطبيق أو من أكواد الطوارئ')} />{problem}<div className="button-row"><button className="primary" disabled={busy}>{t('تأكيد')}</button><button type="button" disabled={busy} onClick={() => setTask('')}>{t('رجوع')}</button></div></form>}</section>;
}
