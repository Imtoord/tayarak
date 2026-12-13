'use client';
import { useI18n, useT } from '../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import { type Account, parseAccounts } from '../accounts.mjs';
import { cairoDay, parseMetrics, presetRange } from '../insights.mjs';
import RecoveryStatus from '../recovery-status';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { Empty, Icon, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import type { WebSession } from '../web-session.mjs';

type Page = ReturnType<typeof parseAccounts>;

/**
 * The platform poster's إدارة العملاء: the customer, the phone, the orders and the spend. The portal's accounts
 * endpoint gives the customer and the phone; it carries no order count and no spend, and it masks the phone on
 * purpose, so those two columns stand empty and say so rather than show a number nothing computed.
 */
function Customers({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const { t, number } = useI18n();
  const desk = useRecovery(session, expired), { read } = desk;
  const [page, setPage] = useState<Page | null>(null), [search, setSearch] = useState(''), [active, setActive] = useState<number | null>(null);
  const load = useCallback(async (after?: string, query = search) => {
    if (!after) setPage(null);
    const next = parseAccounts(await session.request(`admin/users?regionId=${encodeURIComponent(region)}&role=CUSTOMER${query.trim() ? `&search=${encodeURIComponent(query.trim())}` : ''}${after ? `&after=${encodeURIComponent(after)}` : ''}`));
    setPage(old => after && old ? { ...next, items: [...old.items, ...next.items] } : next);
  }, [session, region, search]);
  // The poster's title carries the day's customer count; this is the same figure the home figures read.
  const loadCount = useCallback(async () => {
    const range = presetRange('today', cairoDay());
    const metrics = parseMetrics(await session.request(`admin/regions/${encodeURIComponent(region)}/metrics?from=${range.from}&to=${range.to}`));
    const value = metrics.metrics.activeCustomers.current;
    setActive(value === null ? null : Number(value));
  }, [session, region]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(async () => { await Promise.all([load(), loadCount().catch(() => setActive(null))]); }); }, [session, region]);
  return <>
    <p className="page-note">{active === null ? t('عملاء المنطقة، ورقم الموبايل زي ما الخدمة بترجّعه.') : t('{count} عميل نشط النهارده • ورقم الموبايل زي ما الخدمة بترجّعه.', { count: number(active) })}</p>
    <RecoveryStatus {...desk} />
    <div className="catalog-toolbar">
      <label className="catalog-search"><Icon name="search" /><input type="search" value={search} placeholder={t('يبحث عن عميل...')} onChange={event => setSearch(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') read(() => load()); }} /></label>
      <button className="catalog-icon" disabled={desk.busy} aria-label={t('تحديث')} title={t('تحديث')} onClick={() => read(() => load())}><Icon name="refresh" /></button>
    </div>
    {!page && desk.busy && <Skeleton />}
    {page && !page.items.length && <Empty title={t('مفيش عملاء هنا')}>{t('العميل بيظهر في المنطقة بعد أول طلب.')}</Empty>}
    {!!page?.items.length && <div className="table-scroll"><table className="catalog-table customers-table">
      <thead><tr><th scope="col">{t('العميل')}</th><th scope="col">{t('رقم الهاتف')}</th><th scope="col">{t('الطلبات')}</th><th scope="col">{t('إجمالي الإنفاق')}</th></tr></thead>
      <tbody>{page.items.map((row: Account) => <tr key={row.id}>
        <td className="catalog-name"><span className="avatar" aria-hidden="true">{[...row.displayName.trim()][0] ?? ''}</span><span><strong>{row.displayName}</strong>{!row.isActive && <small>{t('مقفول')}</small>}</span></td>
        <td className="customers-phone"><bdi dir="ltr">{row.phone}</bdi></td>
        <td className="customers-gap"><span aria-label={t('مش متاح')}>—</span></td>
        <td className="customers-gap"><span aria-label={t('مش متاح')}>—</span></td>
      </tr>)}</tbody>
    </table></div>}
    {page?.nextAfter && <button disabled={desk.busy} onClick={() => read(() => load(page.nextAfter ?? undefined))}>{t('عملاء أكتر')}</button>}
    <p className="small-note">{t('الطلبات وإجمالي الإنفاق لسه مش في الخدمة، فمكانهم فاضي. الخدمة بترجّع رقم الموبايل مقنّع (010•••307) لأن الرقم للبحث مش لقايمة اتصال.')}</p>
  </>;
}

export default function Page() {
  const t = useT();
  return <SessionGate title={t('العملاء')} roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <Customers session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>;
}
