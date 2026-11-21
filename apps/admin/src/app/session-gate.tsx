'use client';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ApiError, type Actor, WebSession } from './web-session.mjs';

export default function SessionGate({ title, roles, children }: { title: string; roles: string[]; children: (session: WebSession, expired: () => void) => ReactNode }) {
  const session = useRef(new WebSession()).current;
  useEffect(() => () => session.clear(), [session]);
  const [actor, setActor] = useState<Actor | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  return <main className="shell portal"><header className="header"><div><div className="eyebrow">TAYARAK / {title}</div><h1>طيارك<span>{title}</span></h1></div><Link href="/">معاينة التصميم</Link></header><p className="portal-notice">بيانات من الخدمة • الطلب الحقيقي والدفع والتحويلات غير مفعّلين.</p>{actor ? <><div className="portal-user"><span>أهلاً {actor.displayName}</span><button onClick={() => { setActor(null); setError(''); void session.logout(); }}>تسجيل الخروج</button></div><div key={`${actor.id}:${revision}`}>{children(session, () => setActor(null))}</div></> : <form className="login-card" onSubmit={async event => {
    event.preventDefault(); if (busy) return; const form = event.currentTarget; const values = new FormData(form); setBusy(true); setError('');
    try { const current = await session.login(String(values.get('phone')).trim(), String(values.get('password')), roles); form.reset(); setRevision(n => n + 1); setActor(current); } catch (error) { setError(error instanceof ApiError ? error.message : 'تعذّر تسجيل الدخول.'); } finally { setBusy(false); }
  }}><h2>تسجيل الدخول</h2><p>استخدم حسابك المجهّز من مسؤول الخدمة. مفيش حسابات افتراضية أو اختيار صلاحيات من الشاشة.</p><label>رقم الموبايل بكود الدولة<input name="phone" type="tel" dir="ltr" autoComplete="username" pattern="\+[1-9][0-9]{7,14}" required /></label><label>كلمة المرور<input name="password" type="password" autoComplete="current-password" minLength={15} maxLength={128} required /></label>{error && <p role="alert">{error}</p>}<button className="primary" disabled={busy}>{busy ? 'جاري الدخول…' : 'تسجيل الدخول'}</button></form>}</main>;
}
