'use client';
import { useState } from 'react';
import { usePortalTask } from '../portal-task';
import { egp, type WebSession } from '../web-session.mjs';
import type { Tariff } from '../management.mjs';

/** What the last 30 days of orders would have cost under the draft tariff, next to what they did (Phase 6). */
type Sum = { orders: number; feesPiasters: number; newFeesPiasters: number; commissionPiasters: number; newCommissionPiasters: number; ordersCostingMore: number; ordersCostingLess: number };
export default function HistoryPreview({ session, expired, path, kind, draft }: { session: WebSession; expired: () => void; path: string; kind: string; draft: Tariff | null }) {
  const { busy, error, run } = usePortalTask(expired), [r, setR] = useState<{ live: Sum; test: Sum; truncated: boolean } | null>(null);
  if (!draft) return null;
  const { reason: _reason, ...numbers } = draft as Tariff & { reason?: string };
  const row = (label: string, s: Sum) => s.orders > 0 && <tr><th scope="row">{label} ({s.orders} طلب)</th><td>{egp(s.feesPiasters)} ← {egp(s.newFeesPiasters)}</td><td>{egp(s.commissionPiasters)} ← {egp(s.newCommissionPiasters)}</td><td>{s.ordersCostingMore} أغلى • {s.ordersCostingLess} أرخص</td></tr>;
  return <div className="report"><button disabled={busy} onClick={() => void run(async () => setR(await session.request(`${path}/vehicles/${kind}/tariffs/preview`, { method: 'POST', body: { ...numbers, days: 30 } })))}>قارن بطلبات آخر 30 يوم</button>
    {error && <p role="alert" className="portal-error">{error}</p>}
    {r && (r.live.orders + r.test.orders === 0 ? <p className="hint">مفيش طلبات بالمركبة دي في آخر 30 يوم.</p> :
      <table><thead><tr><th>الطلبات</th><th>رسوم التوصيل (كانت ← هتبقى)</th><th>عمولة طيارك</th><th>الفرق</th></tr></thead><tbody>{row('حقيقية', r.live)}{row('تجريبية', r.test)}</tbody></table>)}
    {r?.truncated && <p className="hint">محسوبة على آخر 5000 طلب بس.</p>}
    <p className="hint">ده حساب بس: مفيش حاجة بتتحفظ لحد ما تضغط «حفظ نسخة جديدة»، والطلبات القديمة مش بتتغير.</p></div>;
}
