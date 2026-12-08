'use client';
import { useCallback, useEffect, useState } from 'react';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { usePortalTask } from '../portal-task';
import { Badge, Empty, Icon, PageHead } from '../ui';
import type { WebSession } from '../web-session.mjs';

/** Shops and Riders who asked to join from /join. Staff call back and record the outcome (Phase 6). */
type Request = { id: string; kind: 'SHOP' | 'RIDER'; name: string; phone: string; detail: string | null; note: string | null; status: string; staffNote: string | null; createdAt: string };
const labels: Record<string, string> = { NEW: 'جديد', CONTACTED: 'اتكلمنا معاه', ACCEPTED: 'اتقبل', DECLINED: 'اتعتذرنا' };

function Requests({ session, expired, regionId }: { session: WebSession; expired: () => void; regionId: string }) {
  const { busy, error, run } = usePortalTask(expired), [rows, setRows] = useState<Request[] | null>(null);
  const load = useCallback(() => run(async () => setRows(await session.request<Request[]>(`admin/join-requests?regionId=${encodeURIComponent(regionId)}`))), [run, session, regionId]);
  useEffect(() => { void load(); }, [load]);
  const set = (row: Request, status: string) => { const staffNote = window.prompt('ملاحظة (اختياري)') ?? ''; void run(async () => { await session.request(`admin/join-requests/${row.id}`, { method: 'PATCH', body: { status, staffNote } }); await load(); }); };
  return <><div className="button-row"><button disabled={busy} onClick={() => void load()}><Icon name="refresh" />تحديث</button></div>
    {error && <p role="alert" className="portal-error">{error}</p>}
    {rows && !rows.length && <Empty title="مفيش طلبات انضمام مفتوحة" />}
    <div className="case-grid">{rows?.map(r => <article className="case-card" key={r.id}><header><div><h3>{r.name}</h3><p>{r.kind === 'SHOP' ? 'محل' : 'مندوب'} • <bdi dir="ltr">{r.phone}</bdi></p></div><Badge tone={r.status === 'NEW' ? 'warning' : 'neutral'}>{labels[r.status] ?? r.status}</Badge></header>
      {r.detail && <p>{r.detail}</p>}{r.note && <p className="preview">{r.note}</p>}{r.staffNote && <p className="hint">ملاحظة: {r.staffNote}</p>}
      <div className="button-row">{r.status === 'NEW' && <button disabled={busy} onClick={() => set(r, 'CONTACTED')}>اتكلمنا معاه</button>}<button disabled={busy} onClick={() => set(r, 'ACCEPTED')}>اتقبل</button><button disabled={busy} onClick={() => set(r, 'DECLINED')}>اعتذار</button></div>
      <p className="hint">لو اتقبل: اعمل الحساب من «الحسابات».</p></article>)}</div></>;
}
export default function Page() { return <SessionGate title="طلبات الانضمام" roles={['ADMIN', 'SUPER_ADMIN', 'SUPPORT']}>{(session, expired) => <><PageHead title="طلبات الانضمام">محلات ومندوبين طلبوا ينضموا من صفحة «انضم لطيارك».</PageHead><RegionScope session={session} expired={expired}>{regionId => <Requests session={session} expired={expired} regionId={regionId} />}</RegionScope></>}</SessionGate>; }
