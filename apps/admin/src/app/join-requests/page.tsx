'use client';
import { msg } from '../../l10n/text.mjs';
import { useT } from '../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { usePortalTask } from '../portal-task';
import { Badge, Empty, Icon, PageHead } from '../ui';
import type { WebSession } from '../web-session.mjs';

/** Shops and Riders who asked to join from /join. Staff call back and record the outcome (Phase 6). */
type Request = { id: string; kind: 'SHOP' | 'RIDER'; name: string; phone: string; detail: string | null; note: string | null; status: string; staffNote: string | null; createdAt: string; email?: string | null; hasAccount?: boolean };
const vehicles: Record<string, string> = { MOTORCYCLE: msg('موتوسيكل'), BICYCLE: msg('عجلة'), TUKTUK: msg('توك توك'), CAR: msg('عربية') };
const labels: Record<string, string> = { NEW: msg('جديد'), CONTACTED: msg('اتكلمنا معاه'), ACCEPTED: msg('اتقبل'), DECLINED: msg('اتعتذرنا') };

function Requests({ session, expired, regionId }: { session: WebSession; expired: () => void; regionId: string }) {
  const t = useT();
  const { busy, error, run } = usePortalTask(expired), [rows, setRows] = useState<Request[] | null>(null);
  const load = useCallback(() => run(async () => setRows(await session.request<Request[]>(`admin/join-requests?regionId=${encodeURIComponent(regionId)}`))), [run, session, regionId]);
  useEffect(() => { void load(); }, [load]);
  const set = (row: Request, status: string) => { const staffNote = window.prompt(row.hasAccount && status === 'ACCEPTED' ? t('المندوب هيقدر يستقبل طلبات ويشيل كاش. اتأكدت من رقمه وشخصيته؟ اكتب ملاحظة (اختياري)') : row.hasAccount && status === 'DECLINED' ? t('حساب المندوب هيتقفل. ملاحظة للفريق (اختياري)') : t('ملاحظة (اختياري)')); if (staffNote === null) return; void run(async () => { await session.request(`admin/join-requests/${row.id}`, { method: 'PATCH', body: { status, staffNote } }); await load(); }); };
  return <><div className="button-row"><button disabled={busy} onClick={() => void load()}><Icon name="refresh" /><span className="label">{t('تحديث')}</span></button></div>
    {error && <p role="alert" className="portal-error">{t(error)}</p>}
    {rows && !rows.length && <Empty title={t('مفيش طلبات انضمام مفتوحة')} />}
    <div className="case-grid">{rows?.map(r => <article className="case-card" key={r.id}><header><div><h3>{r.name}</h3><p>{r.kind === 'SHOP' ? t('محل') : t('مندوب')} • <bdi dir="ltr">{r.phone}</bdi></p></div><Badge tone={r.status === 'NEW' ? 'warning' : 'neutral'}>{t(labels[r.status] ?? r.status)}</Badge></header>
      {r.hasAccount && <p><Badge tone="info">{t('عمل حسابه بنفسه')}</Badge> {r.email && <bdi dir="ltr">{r.email}</bdi>}</p>}
      {r.detail && <p>{r.hasAccount && vehicles[r.detail] ? t(vehicles[r.detail]) : r.detail}</p>}{r.note && <p className="preview">{r.note}</p>}{r.staffNote && <p className="hint">{t('ملاحظة:')} {r.staffNote}</p>}
      <div className="button-row">{r.status === 'NEW' && <button disabled={busy} onClick={() => set(r, 'CONTACTED')}>{t('اتكلمنا معاه')}</button>}{(!r.hasAccount || session.actor?.role !== 'SUPPORT') && <><button disabled={busy} onClick={() => set(r, 'ACCEPTED')}>{r.hasAccount ? t('فعّل الحساب') : t('اتقبل')}</button><button disabled={busy} onClick={() => set(r, 'DECLINED')}>{t('اعتذار')}</button></>}</div>
      <p className="hint">{r.hasAccount ? t('الإيميل متأكد بكود، لكن رقم الموبايل لأ. كلّمه وشوف بطاقته قبل التفعيل. حدوده بتتظبط من «المناديب».') : t('لو اتقبل: اعمل الحساب من «الحسابات».')}</p></article>)}</div></>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('طلبات الانضمام')} roles={['ADMIN', 'SUPER_ADMIN', 'SUPPORT']}>{(session, expired) => <><PageHead title={t('طلبات الانضمام')}>{t('محلات ومندوبين طلبوا ينضموا من صفحة «انضم لطيارك».')}</PageHead><RegionScope session={session} expired={expired}>{regionId => <Requests session={session} expired={expired} regionId={regionId} />}</RegionScope></>}</SessionGate>; }
