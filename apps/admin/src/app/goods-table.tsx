import { type GoodsBranch, pounds } from './settlements.mjs';

export default function GoodsTable({ rows }: { rows: GoodsBranch[] }) {
  return <div className="table-scroll" role="region" aria-label="بضاعة الفروع" tabIndex={0}><table><caption>قيمة البضاعة اللي اتسلمت من كل فرع</caption>
    <thead><tr><th scope="col">الفرع</th><th scope="col">طلبات</th><th scope="col">قيمة البضاعة</th><th scope="col">استلمه الفرع</th><th scope="col">باقي للفرع</th><th scope="col">مرتجع مقبول</th></tr></thead>
    <tbody>{rows.map(row => <tr key={row.branchId}><th scope="row">{row.vendorName}{row.branchLabel !== row.vendorName && <small>{row.branchLabel}</small>}</th><td>{row.orders}</td><td>{pounds(row.goodsPiasters)}</td>
      <td>{row.receivedPiasters === null ? 'تحت المراجعة' : pounds(row.receivedPiasters)}</td><td><strong>{row.duePiasters === null ? 'تحت المراجعة' : pounds(row.duePiasters)}</strong></td>
      <td>{pounds(row.returnedPiasters)}{row.openReturns > 0 && <small>{row.openReturns} لسه مفتوح</small>}</td></tr>)}</tbody></table></div>;
}
