/**
 * The accountant's export of the real cash ledger (docs/production/LEDGER.md). One line per ledger row, in pounds from
 * whole piasters, formula-safe (csvCell), with a byte-order mark for Excel. Reversed rows stay, marked: an accountant
 * sees the row and its reversal, never a silently edited total.
 */
import { csv, pounds } from './sales-report.mjs';

export const ledgerKinds = {
  MERCHANT_GOODS_PAYMENT: 'دفع المندوب للمحل (بضاعة)',
  MERCHANT_GOODS_REFUND: 'المحل رجّع فلوس للمندوب',
  CUSTOMER_GOODS_COLLECTION: 'تحصيل بضاعة من العميل',
  CUSTOMER_FEE_COLLECTION: 'تحصيل رسوم توصيل',
  RIDER_COMMISSION_ACCRUAL: 'عمولة مستحقة على المندوب',
  RIDER_COMMISSION_PAYMENT: 'دفع عمولة من المندوب',
  REVERSAL: 'إلغاء قيد',
  ANYTHING_GOODS_PURCHASE: 'المندوب اشترى طلب «اطلب أي حاجة» بفلوسه',
  ANYTHING_GOODS_COLLECTION: 'تحصيل فاتورة «اطلب أي حاجة» من العميل',
  // Owner decisions D4 and D19 (LEDGER.md): refunds to customers and the platform's payouts, each its own line.
  SHOP_CUSTOMER_REFUND: 'المحل رجّع فلوس بضاعة مرتجعة للعميل',
  RIDER_FAULT_CHARGE: 'غرامة على المندوب (رسوم توصيل بسبب خطأه)',
  CUSTOMER_FEE_REFUND: 'المنصة رجّعت رسوم التوصيل للعميل',
  RIDER_CHARGE_PAYMENT: 'دفع غرامة من المندوب',
  ANYTHING_REFUSAL_REIMBURSEMENT: 'المنصة رجّعت للمندوب فلوس مشتريات رفضها العميل',
};

/** @param {{ from: string, to: string, rows: any[] }} ledger */
export function ledgerCsv(ledger) {
  const head = ['id', 'occurredAt (UTC)', 'recordedAt (UTC)', 'kind', 'kindArabic', 'amountEGP', 'amountPiasters', 'currency', 'riderId', 'orderId', 'vendorOrderId', 'branchId', 'answer', 'reversalOfId', 'reversedById', 'actorRole', 'evidenceReference', 'note', 'anythingOrderId'];
  return csv([head, ...ledger.rows.map(r => {
    if (!Number.isSafeInteger(r.amountPiasters) || r.amountPiasters < 1) throw new Error('Invalid ledger row');
    return [r.id, r.occurredAt, r.recordedAt, r.kind, ledgerKinds[r.kind] ?? r.kind, pounds(r.amountPiasters), r.amountPiasters, r.currency, r.riderId, r.orderId, r.vendorOrderId, r.branchId, r.answer, r.reversalOfId, r.reversedById, r.actorRole, r.evidenceReference, r.note, r.anythingOrderId];
  })]);
}
