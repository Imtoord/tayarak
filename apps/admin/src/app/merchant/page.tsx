'use client';
import { useI18n, useT } from '../../l10n/provider';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import SessionGate from '../session-gate';
import { useSharedSession } from '../session-provider';
import { Icon } from '../ui';
import { AreaChart, DonutChart, type Kpi, Kpis } from '../charts';
import { delta, seriesDays, shiftDay, statusRing } from '../dash.mjs';
import { cairoDay } from '../insights.mjs';
import { parseSalesReport } from '../sales-report.mjs';
import type { Counts } from './today';
import { WebSession } from '../web-session.mjs';
type Totals = { orders: number; goodsPiasters: number };
type Page = { items: unknown[]; pageInfo: { nextCursor: string | null } };
const waiting = ['PENDING', 'ACCEPTED', 'PREPARING', 'READY'] as const;
/** Sheet 1, whole: the shop's header, today's four figures, the week's line and the ring. Everything else is its own screen. */
function Dashboard({ session }: { session: WebSession }) {
  const { t, date, number } = useI18n(), { actor } = useSharedSession();
  const [asked, setAsked] = useState(0);
  // This week's sales, the week before it (for the movement) and today's, from the report «مبيعات الفروع» shows. A shop
  // with no branch yet gets no report, and the figures stay empty rather than zero.
  const [week, setWeek] = useState<{ totals: Totals; days: { day: string; orders: number; goodsPiasters: number }[] } | null>(null);
  const [before, setBefore] = useState<Totals | null>(null), [todaySales, setTodaySales] = useState<Totals | null>(null), [yesterday, setYesterday] = useState<Totals | null>(null);
  const [counts, setCounts] = useState<Counts | null>(null);
  useEffect(() => {
    let alive = true;
    const today = cairoDay();
    void (async () => {
      try {
        const [thisWeek, lastWeek, todayOnly, yesterdayOnly] = await Promise.all([
          session.request(`merchant/sales-report?from=${shiftDay(today, -6)}&to=${today}`),
          session.request(`merchant/sales-report?from=${shiftDay(today, -13)}&to=${shiftDay(today, -7)}`),
          session.request(`merchant/sales-report?from=${today}&to=${today}`),
          session.request(`merchant/sales-report?from=${shiftDay(today, -1)}&to=${shiftDay(today, -1)}`),
        ]);
        if (!alive) return;
        const report = parseSalesReport(thisWeek);
        setWeek({ totals: report.totals, days: report.days });
        setBefore(parseSalesReport(lastWeek).totals); setTodaySales(parseSalesReport(todayOnly).totals); setYesterday(parseSalesReport(yesterdayOnly).totals);
      } catch { if (alive) { setWeek(null); setBefore(null); setTodaySales(null); setYesterday(null); } }
      // What the shop is working on right now, counted per status so each column of the ring is a real count.
      try {
        const pages = await Promise.all(waiting.map(status => session.request<Page>(`vendor-orders?limit=100&status=${status}`)));
        if (!alive) return;
        const of = (statuses: readonly string[]) => ({ count: pages.reduce((sum, page, i) => sum + (statuses.includes(waiting[i]) ? page.items.length : 0), 0), more: pages.some((page, i) => statuses.includes(waiting[i]) && page.pageInfo.nextCursor !== null) });
        setCounts({ fresh: of(['PENDING']), work: of(['ACCEPTED', 'PREPARING']), ready: of(['READY']) });
      } catch { if (alive) setCounts(null); }
    })();
    return () => { alive = false; };
  }, [session, asked]);
  const weekFrom = shiftDay(cairoDay(), -6), todayDay = cairoDay();
  const weekDays = week ? seriesDays(week.days, weekFrom, todayDay, row => row.goodsPiasters) : [];
  const live = counts ? counts.fresh.count + counts.work.count + counts.ready.count : null;
  // Sheet 1's ring: today's orders by the state they are in, biggest first, with the total in the middle.
  const ring = statusRing([
    { key: 'delivered', label: t('مكتملة'), value: todaySales?.orders ?? 0, tone: 'success' },
    { key: 'ready', label: t('مستنية المندوب'), value: counts?.ready.count ?? 0, tone: 'brand' },
    { key: 'preparing', label: t('قيد التنفيذ'), value: counts?.work.count ?? 0, tone: 'gold' },
    { key: 'new', label: t('جديدة'), value: counts?.fresh.count ?? 0, tone: 'info' },
  ]);
  const todayOrders = todaySales && counts ? todaySales.orders + counts.fresh.count + counts.work.count + counts.ready.count : null;
  // The sheet's order, right to left: the money, what is being prepared, what is done, and how many orders came today.
  const figures: Kpi[] = [
    { key: 'sales', label: t('إجمالي المبيعات'), value: todaySales ? <bdi>{number(Math.round(todaySales.goodsPiasters / 100))}</bdi> : t('مش متاح'), icon: 'ledger', tone: 'brand', glyph: 'money', move: todaySales && yesterday ? delta(todaySales.goodsPiasters, yesterday.goodsPiasters) : undefined },
    { key: 'live', label: t('قيد التنفيذ'), value: live === null ? t('مش متاح') : number(live), icon: 'clock', tone: 'gold', glyph: 'clock' },
    { key: 'done', label: t('الطلبات المكتملة'), value: todaySales ? number(todaySales.orders) : t('مش متاح'), icon: 'check', tone: 'success', glyph: 'bag', move: todaySales && yesterday ? delta(todaySales.orders, yesterday.orders) : undefined },
    { key: 'orders', label: t('الطلبات اليوم'), value: todayOrders === null ? t('مش متاح') : number(todayOrders), icon: 'orders', tone: 'info', glyph: 'tag' },
  ];
  return <><section className="card shop-head" aria-label={t('لوحة التحكم')}>
      <div className="shop-head-main"><div><p className="shop-greeting"><img className="shop-wave" src="/emoji/1f44b-waving-hand.png" alt="" width={28} height={28} />{t('مرحباً، {name}', { name: actor?.displayName ?? '' })}</p><p className="shop-date">{t('إليك ملخص أداء المحل النهارده، {day}', { day: date(Date.now(), { dateStyle: 'long' }) })}</p></div></div>
      <div className="shop-head-actions"><span className="shop-avatar" aria-hidden="true">{[...(actor?.displayName.trim() ?? '')][0] ?? ''}</span><Link className="icon-button" href="/merchant/notifications" aria-label={t('الإشعارات')}><Icon name="bell" /></Link><button onClick={() => setAsked(value => value + 1)}><Icon name="refresh" />{t('تحديث')}</button></div>
    </section>
    <Kpis items={figures} />
    <div className="dash-row">
      <AreaChart height={300} title={t('المبيعات خلال آخر 7 أيام')} values={weekDays.map(day => day.value)} labels={weekDays.map(day => `${Number(day.day.slice(8, 10))}/${Number(day.day.slice(5, 7))}`)} />
      <DonutChart title={t('الطلبات حسب الحالة')} slices={ring.rows} centerLabel={t('طلبات')} />
    </div></>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('لوحة التحكم')} roles={['MERCHANT']}>{(session) => <Dashboard session={session} />}</SessionGate>;
}
