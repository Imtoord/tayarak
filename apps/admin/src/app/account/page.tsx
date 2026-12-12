'use client';
import { useI18n, useT } from '../../l10n/provider';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { roleLabels } from '../accounts.mjs';
import { usePortalTask } from '../portal-task';
import SecondStep, { type Mfa } from '../second-step';
import SessionGate from '../session-gate';
import { useSharedSession } from '../session-provider';
import { NewPassword } from '../sign-in';
import { Badge, Skeleton } from '../ui';
import { ApiError, type WebSession } from '../web-session.mjs';

type Account = { phone: string; displayName: string; role: string; mfa: Mfa; sessions: { createdAt: string; current: boolean }[] };
function MyAccount({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, date } = useI18n();
  const { busy, error, run } = usePortalTask(expired), { setActor } = useSharedSession();
  const [view, setView] = useState<Account | null>(null), [done, setDone] = useState('');
  const load = useCallback(async () => setView(await session.request<Account>('auth/account')), [session]);
  useEffect(() => { void run(load); }, [run, load]);
  const submit = (message: string, action: (value: (name: string) => string) => Promise<void>) => (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setDone(''); const form = event.currentTarget, values = new FormData(form);
    void run(async () => { await action(name => String(values.get(name) ?? '')); form.reset(); await load(); setDone(message); });
  };
  if (!view) return error ? <p role="alert" className="portal-error">{t(error)}</p> : <Skeleton />;
  return <>{error && <p role="alert" className="portal-error">{t(error)}</p>}{done && <p role="status" className="portal-success">{done}</p>}
    <div className="account-grid"><section className="panel"><h3>{t('بياناتك')}</h3><p><bdi dir="ltr">{view.phone}</bdi> • {t(roleLabels[view.role])}</p>
      <form className="edit-form" onSubmit={submit(t('الاسم اتغير.'), async value => { const saved = await session.request<Account>('auth/account', { method: 'PATCH', body: { displayName: value('displayName').trim() } }); setActor(session.renamed(saved.displayName)); })}><label>{t('الاسم')}<input name="displayName" defaultValue={view.displayName} key={view.displayName} maxLength={80} autoComplete="name" required /></label><button className="primary" disabled={busy}>{t('حفظ الاسم')}</button></form></section>
      <section className="panel"><h3>{t('كلمة المرور')}</h3><form className="edit-form" onSubmit={submit(t('كلمة المرور اتغيرت، والأجهزة التانية خرجت.'), async value => { try { await session.request('auth/password', { method: 'POST', body: { currentPassword: value('current'), newPassword: value('password') } }); } catch (problem) { throw problem instanceof ApiError && problem.status === 400 ? new ApiError(400, t('كلمة المرور الحالية غلط، أو الجديدة زي القديمة.')) : problem; } })}>
        <label>{t('كلمة المرور الحالية')}<input name="current" type="password" autoComplete="current-password" minLength={15} maxLength={128} required /></label><NewPassword /><button className="primary" disabled={busy}>{t('تغيير كلمة المرور')}</button></form></section>
      {view.mfa.available && <SecondStep session={session} expired={expired} mfa={view.mfa} onChange={() => void run(load)} />}
      <section className="panel"><h3>{t('الأجهزة المفتوح عليها حسابك')}</h3><ul className="branch-list">{view.sessions.map((row, index) => <li key={index}><div><strong>{row.current ? t('الجهاز ده') : t('جهاز تاني')}</strong><span>{t('دخل {at}', { at: date(row.createdAt) })}</span></div>{row.current && <Badge tone="success">{t('دلوقتي')}</Badge>}</li>)}</ul>
        {view.sessions.length > 1 && <button className="danger" disabled={busy} onClick={() => { setDone(''); void run(async () => { await session.request('auth/sessions/end-others', { method: 'POST' }); await load(); setDone(t('الأجهزة التانية خرجت.')); }); }}>{t('خروج من الأجهزة التانية')}</button>}</section></div></>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('حسابي')} roles={['MERCHANT', 'SUPPORT', 'FINANCE', 'ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <MyAccount session={session} expired={expired} />}</SessionGate>; }
