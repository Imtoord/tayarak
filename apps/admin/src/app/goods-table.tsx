import { useT } from '../l10n/provider';
import { msg } from '../l10n/text.mjs';
import { placeName } from './names.mjs';
import { type GoodsBranch, pounds } from './settlements.mjs';

/** What each branch's delivered goods were worth, what it received and what is left; a card per branch on a phone. */
export default function GoodsTable({ rows }: { rows: GoodsBranch[] }) {
  const t = useT();
  return <div className="table-card" role="region" aria-label={t('بضاعة الفروع')} tabIndex={0}><table className="data-table stack"><caption className="visually-hidden">{t('قيمة البضاعة اللي اتسلمت من كل فرع')}</caption>
    <thead><tr><th scope="col">{t('الفرع')}</th><th scope="col">{t('طلبات')}</th><th scope="col">{t('قيمة البضاعة')}</th><th scope="col">{t('استلمه الفرع')}</th><th scope="col">{t('باقي للفرع')}</th><th scope="col">{t('مرتجع مقبول')}</th></tr></thead>
    <tbody>{rows.map(row => <tr key={row.branchId}><td className="cell-wide"><strong>{placeName(row.vendorName, row.branchLabel)}</strong></td><td data-label={t('طلبات')}>{row.orders}</td><td data-label={t('قيمة البضاعة')}><bdi>{t(pounds(row.goodsPiasters))}</bdi></td>
      <td data-label={t('استلمه الفرع')}><bdi>{t(row.receivedPiasters === null ? msg('تحت المراجعة') : pounds(row.receivedPiasters))}</bdi></td><td data-label={t('باقي للفرع')}><strong><bdi>{t(row.duePiasters === null ? msg('تحت المراجعة') : pounds(row.duePiasters))}</bdi></strong></td>
      <td data-label={t('مرتجع مقبول')}><bdi>{t(pounds(row.returnedPiasters))}</bdi>{row.openReturns > 0 && <small>{t('{count} لسه مفتوح', { count: row.openReturns })}</small>}</td></tr>)}</tbody></table></div>;
}
