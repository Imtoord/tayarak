'use client';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { useI18n } from '../l10n/provider';
import { type AccountRow, balanceWords, besidePeriod, commissionKinds, ownBalanceWords, parseShopAccount, percentText, rowState, type ShopAccount } from './commission.mjs';
import { orderCode } from './payments.mjs';
import RecoveryStatus from './recovery-status';
import { Badge, Empty, Segments, Skeleton } from './ui';
import { useRecovery } from './use-recovery';
import type { WebSession } from './web-session.mjs';

/**
 * One shop's commission account: what it owed before the period, every movement, and what it owes after it. The shop reads
 * the same account as staff (docs/production/SHOP_COMMISSION.md). `refreshed` reads it again after the page around it was
 * read again; `own` speaks to the shop itself.
 */
export default function ShopAccountView({ session, expired, branchId, refreshed = 0, own = false, onRead, rowActions }: { session: WebSession; expired: () => void; branchId: string; refreshed?: number; own?: boolean; onRead?: (account: ShopAccount) => void; rowActions?: (row: AccountRow) => ReactNode }) {
  const { t, money, signedMoney, date } = useI18n();
  const desk = useRecovery(session, expired), { read } = desk;
  // Every press is a new object, so it reads again also when the last answer never came.
  const [query, setQuery] = useState({ text: '' }), [account, setAccount] = useState<ShopAccount | null>(null);
  const load = useCallback(async () => { const next = parseShopAccount(await session.request(`commission/shops/${encodeURIComponent(branchId)}/statement${query.text}`)); setAccount(next); onRead?.(next); }, [session, branchId, query, onRead]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(load); }, [load, refreshed]);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
  const last = account && new Date(new Date(account.periodEnd).getTime() - 1), current = !!account && Date.parse(account.periodEnd) > Date.now(), words = own ? ownBalanceWords : balanceWords;
  return <section className="report" aria-label={t('حساب عمولة المحل')}>
    <div className="filter-row"><Segments<ShopAccount['period']> label={t('الفترة')} value={account?.period ?? 'WEEK'} disabled={desk.busy} onChange={next => setQuery({ text: next === 'WEEK' ? '' : `?monthOf=${today.slice(0, 7)}` })} options={[{ value: 'WEEK', label: t('بالأسبوع') }, { value: 'MONTH', label: t('بالشهر') }]} />
      {account && <div className="button-row"><button disabled={desk.busy} onClick={() => setQuery({ text: besidePeriod(account, -1) })}>{t('اللي قبله')}</button><button disabled={desk.busy || current} onClick={() => setQuery({ text: besidePeriod(account, 1) })}>{t('اللي بعده')}</button></div>}</div>
    <RecoveryStatus {...desk} />{!account && desk.busy && <Skeleton rows={2} />}{!account && desk.error && <button onClick={() => read(load)}>{t('حاول تاني')}</button>}
    {account && last && <><p className="hint">{t('من {from} لحد {to}', { from: date(account.periodStart, 'date'), to: date(last, 'date') })}</p>
      <dl className="finance-balances"><div><dt>{t('الرصيد أول الفترة')} <small className="muted">({t(words(account.openingPiasters))})</small></dt><dd><bdi>{money(Math.abs(account.openingPiasters))}</bdi></dd></div>
        <div><dt>{t('بضاعة عليها عمولة في الفترة')}</dt><dd><bdi>{money(account.goodsPiasters)}</bdi></dd></div>
        <div className="grand"><dt>{t('الرصيد آخر الفترة')} <small className="muted">({t(words(account.closingPiasters))})</small></dt><dd><bdi>{money(Math.abs(account.closingPiasters))}</bdi></dd></div></dl>
      {!account.rows.length ? <Empty icon="wallet" title={t('مفيش حركة في الفترة دي')} /> : <div className="table-card"><table className="data-table stack"><caption className="visually-hidden">{t('حركات عمولة المحل')}</caption>
        <thead><tr><th scope="col">{t('الحركة')}</th><th scope="col">{t('الوقت')}</th><th scope="col">{t('الحساب')}</th><th scope="col">{t('المبلغ')}</th><th scope="col">{t('الحالة')}</th></tr></thead>
        <tbody>{account.rows.map(row => { const state = rowState(row); return <tr key={row.id}>
          <td className="cell-wide"><strong>{t(commissionKinds[row.kind])}</strong>{row.orderId && <small><bdi>{orderCode(row.orderId)}</bdi></small>}{row.evidenceReference && <small>{t('إيصال {reference}', { reference: row.evidenceReference })}</small>}{row.note && <small>{row.note}</small>}{row.answerNote && <small>{t('رد المراجع: {note}', { note: row.answerNote })}</small>}</td>
          <td className="muted">{date(row.recordedAt, 'shortDateTime')}</td>
          <td className={row.goodsPiasters === null ? 'cell-none' : undefined} data-label={t('الحساب')}>{row.goodsPiasters === null ? <span className="muted">—</span> : <bdi>{t('{percent} من {goods}', { percent: percentText(row.commissionBps ?? 0), goods: money(row.goodsPiasters) })}</bdi>}</td>
          <td data-label={t('المبلغ')}><strong><bdi>{row.signedPiasters === 0 ? money(row.amountPiasters) : signedMoney(row.signedPiasters)}</bdi></strong>{row.signedPiasters === 0 && <small>{t('مش محسوب')}</small>}</td>
          <td className={state ? undefined : 'cell-none'}>{state ? <Badge tone={state.tone}>{state.label}</Badge> : <span className="muted">—</span>}{rowActions?.(row)}</td></tr>; })}</tbody></table></div>}</>}
  </section>;
}
