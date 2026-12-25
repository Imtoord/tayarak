'use client';
import { useEffect, useState } from 'react';
import { useI18n } from '../l10n/provider';
import { balanceWords, type OwnCommission, parseOwnCommission, percentText } from './commission.mjs';
import RecoveryStatus from './recovery-status';
import ShopAccountView from './shop-account';
import { Segments, Skeleton } from './ui';
import { useRecovery } from './use-recovery';
import { serviceOff, type WebSession } from './web-session.mjs';

/** «عمولة طيارك» for the shop: its percentage, what it owes, and every movement (docs/production/SHOP_COMMISSION.md). */
export default function OwnCommissionSection({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, money } = useI18n(), desk = useRecovery(session, expired), { read } = desk;
  const [rows, setRows] = useState<OwnCommission[] | null>(null), [chosen, setChosen] = useState('');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(async () => setRows(parseOwnCommission(await session.request('commission/own')))); }, [session]);
  const branch = rows?.find(row => row.branchId === chosen) ?? rows?.[0];
  // An account with no branch has nothing here, and neither has a server that does not know this page yet.
  if ((rows && !branch) || desk.error === serviceOff) return null;
  return <section className="report" aria-labelledby="own-commission"><h2 id="own-commission">{t('عمولة طيارك')}</h2>
    <p className="hint">{t('إنت بتاخد تمن بضاعتك كامل من المندوب. العمولة نسبة من تمن البضاعة اللي اتسلمت، وبتدفعها لطيارك لوحدها.')}</p>
    <RecoveryStatus {...desk} />{!rows && desk.busy && <Skeleton rows={1} />}
    {rows && rows.length > 1 && <div className="filter-row"><Segments label={t('الفرع')} value={branch!.branchId} onChange={setChosen} options={rows.map(row => ({ value: row.branchId, label: row.label }))} /></div>}
    {branch && <><dl className="finance-balances"><div><dt>{t('نسبتك')}</dt><dd>{percentText(branch.commissionBps)}</dd></div><div className="grand"><dt>{branch.outstandingPiasters > 0 ? t('عليك لطيارك') : branch.outstandingPiasters < 0 ? t('ليك عند طيارك') : t('مفيش حاجة عليك')}</dt><dd><bdi>{money(Math.abs(branch.outstandingPiasters))}</bdi></dd></div></dl>
      {(branch.commissionBps > 0 || branch.outstandingPiasters !== 0 || branch.version > 0) && <ShopAccountView key={branch.branchId} session={session} expired={expired} branchId={branch.branchId} />}</>}
  </section>;
}
