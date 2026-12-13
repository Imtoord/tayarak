'use client';
import { useI18n } from '../../l10n/provider';
import { useEffect, useState } from 'react';
import { usePortalTask } from '../portal-task';
import { Figures, type Figure } from '../ui';
import type { WebSession } from '../web-session.mjs';

type Count = { count: number; more: boolean };
export type Counts = { fresh: Count; work: Count; ready: Count };
const cairoToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
const shown = ({ count, more }: Count) => more ? `${count}+` : count;

/** The shop's numbers now. The sales are the same report as «مبيعات الفروع» for today; without it only the counts show. */
export default function Today({ session, expired, counts, asked }: { session: WebSession; expired: () => void; counts: Counts | null; asked: number }) {
  const { t, money } = useI18n(), { run } = usePortalTask(expired);
  const [sales, setSales] = useState<{ orders: number; goodsPiasters: number } | null>(null);
  useEffect(() => { const day = cairoToday(); setSales(null); void run(async () => { setSales((await session.request<{ totals: { orders: number; goodsPiasters: number } }>(`merchant/sales-report?from=${day}&to=${day}`)).totals); }); }, [run, session, asked]);
  if (!counts) return null;
  const items: Figure[] = [
    { icon: 'orders', tone: 'danger', label: t('طلبات جديدة'), value: shown(counts.fresh) },
    { icon: 'clock', tone: 'warning', label: t('قيد التجهيز'), value: shown(counts.work) },
    { icon: 'box', tone: 'info', label: t('مستني المندوب'), value: shown(counts.ready) },
  ];
  if (sales) items.push({ icon: 'check', tone: 'success', label: t('اتسلّم من طلبات النهارده'), value: sales.orders }, { icon: 'ledger', label: t('مبيعات النهارده'), value: <bdi>{money(sales.goodsPiasters)}</bdi> });
  return <Figures items={items} className="shop-figures" />;
}
