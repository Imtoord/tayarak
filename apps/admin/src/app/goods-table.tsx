import { useT } from '../l10n/provider';
import { msg } from '../l10n/text.mjs';
import { type GoodsBranch, pounds } from './settlements.mjs';

export default function GoodsTable({ rows }: { rows: GoodsBranch[] }) {
  const t = useT();
  return <div className="table-scroll" role="region" aria-label={t('بضاعة الفروع')} tabIndex={0}><table><caption>{t('قيمة البضاعة اللي اتسلمت من كل فرع')}</caption>
    <thead><tr><th scope="col">{t('الفرع')}</th><th scope="col">{t('طلبات')}</th><th scope="col">{t('قيمة البضاعة')}</th><th scope="col">{t('استلمه الفرع')}</th><th scope="col">{t('باقي للفرع')}</th><th scope="col">{t('مرتجع مقبول')}</th></tr></thead>
    <tbody>{rows.map(row => <tr key={row.branchId}><th scope="row">{row.vendorName}{row.branchLabel !== row.vendorName && <small>{row.branchLabel}</small>}</th><td>{row.orders}</td><td>{t(pounds(row.goodsPiasters))}</td>
      <td>{t(row.receivedPiasters === null ? msg('تحت المراجعة') : pounds(row.receivedPiasters))}</td><td><strong>{t(row.duePiasters === null ? msg('تحت المراجعة') : pounds(row.duePiasters))}</strong></td>
      <td>{t(pounds(row.returnedPiasters))}{row.openReturns > 0 && <small>{t('{count} لسه مفتوح', { count: row.openReturns })}</small>}</td></tr>)}</tbody></table></div>;
}
