'use client';
import { useI18n } from '../../l10n/provider';
import { useEffect, useState } from 'react';
import { usePortalTask } from '../portal-task';
import { Figures } from '../ui';
import type { WebSession } from '../web-session.mjs';

const cairoToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });

/** Today's sales: the same report as «مبيعات الفروع», for today. What waits is on the orders page. */
export default function Today({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, money } = useI18n(), { run } = usePortalTask(expired);
  const [sales, setSales] = useState<{ orders: number; goodsPiasters: number } | null>(null);
  useEffect(() => { const day = cairoToday(); void run(async () => { setSales((await session.request<{ totals: { orders: number; goodsPiasters: number } }>(`merchant/sales-report?from=${day}&to=${day}`)).totals); }); }, [run, session]);
  if (!sales) return null;
  return <Figures items={[{ icon: 'check', tone: 'success', label: t('اتسلّم من طلبات النهارده'), value: sales.orders }, { icon: 'ledger', label: t('مبيعات النهارده'), value: <bdi>{money(sales.goodsPiasters)}</bdi> }]} className="shop-figures" />;
}
