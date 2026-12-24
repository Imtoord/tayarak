'use client';
import { useI18n } from '../../l10n/provider';
import { useState } from 'react';
import { usePortalTask } from '../portal-task';
import type { WebSession } from '../web-session.mjs';
import type { Tariff } from '../management.mjs';
import { comparisonKey } from '../price-preview.mjs';
import { ordersText } from '../settlements.mjs';

/** What the last 30 days of orders would have cost under the draft tariff, next to what they did (Phase 6). */
type Sum = { orders: number; feesPiasters: number; newFeesPiasters: number; commissionPiasters: number; newCommissionPiasters: number; ordersCostingMore: number; ordersCostingLess: number };
export default function HistoryPreview({ session, expired, path, kind, draft }: { session: WebSession; expired: () => void; path: string; kind: string; draft: Tariff | null }) {
  const { t, money, dir } = useI18n();
  const { busy, error, run } = usePortalTask(expired), [made, setMade] = useState<{ key: string; result: { live: Sum; test: Sum; truncated: boolean } } | null>(null);
  if (!draft) return null;
  const { reason: _reason, ...numbers } = draft as Tariff & { reason?: string }, url = `${path}/vehicles/${kind}/tariffs/preview`, key = comparisonKey(url, draft);
  // Only for the numbers it was made with: after an edit the table goes away until the admin compares again.
  const r = made?.key === key ? made.result : null;
  // Was, then will be: the arrow points the way the line reads (left in Arabic, right in English).
  const change = (from: number, to: number) => `${money(from)} ${dir === 'rtl' ? '←' : '→'} ${money(to)}`;
  const row = (label: string, s: Sum) => s.orders > 0 && <tr><th scope="row">{`${label} (${t(ordersText(s.orders))})`}</th><td>{change(s.feesPiasters, s.newFeesPiasters)}</td><td>{change(s.commissionPiasters, s.newCommissionPiasters)}</td><td>{t('{more} أغلى • {less} أرخص', { more: s.ordersCostingMore, less: s.ordersCostingLess })}</td></tr>;
  return <div className="report"><button disabled={busy} onClick={() => void run(async () => { const result = await session.request<NonNullable<typeof r>>(url, { method: 'POST', body: { ...numbers, days: 30 } }); setMade({ key, result }); })}>{t('قارن بطلبات آخر 30 يوم')}</button>
    {error && <p role="alert" className="portal-error">{t(error)}</p>}
    {r && (r.live.orders + r.test.orders === 0 ? <p className="hint">{t('مفيش طلبات بالمركبة دي في آخر 30 يوم.')}</p> :
      <table><thead><tr><th>{t('الطلبات')}</th><th>{t('رسوم التوصيل (كانت ← هتبقى)')}</th><th>{t('عمولة طيارك')}</th><th>{t('الفرق')}</th></tr></thead><tbody>{row(t('حقيقية'), r.live)}{row(t('تجريبية'), r.test)}</tbody></table>)}
    {r?.truncated && <p className="hint">{t('محسوبة على آخر 5000 طلب بس.')}</p>}
    <p className="hint">{t('ده حساب بس: مفيش حاجة بتتحفظ لحد ما تضغط «حفظ نسخة جديدة»، والطلبات القديمة مش بتتغير.')}</p></div>;
}
