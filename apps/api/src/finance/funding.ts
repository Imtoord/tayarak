/** Sandbox arithmetic only. Inputs must come from future authorized, verified
 * persistence/adapters; this module neither authenticates nor verifies funds.
 * External cash is a separate memorandum book, never platform revenue/custody.
 */
export type FundingMode = 'RIDER_COD' | 'CUSTOMER_DIRECT' | 'PLATFORM_MERCHANT' | 'PLATFORM_RIDER';
export type Flow = 'RIDER_TO_MERCHANT' | 'CUSTOMER_TO_RIDER' | 'CUSTOMER_TO_MERCHANT' | 'CUSTOMER_TO_PLATFORM' | 'PLATFORM_TO_MERCHANT' | 'PLATFORM_TO_RIDER';
export type Intent = Readonly<{ orderId: string; vendorOrderId: string; orderVersion: number; currency: 'EGP'; expectedPiasters: number; mode: FundingMode; isSandbox: true }>;
export type Transfer = Readonly<{ id: string; vendorOrderId: string; currency: 'EGP'; flow: Flow; amountPiasters: number; state: 'CLAIMED' | 'PENDING' | 'REJECTED' | 'VERIFIED'; isSandbox: true; verification?: Readonly<{ method: 'SANDBOX_PROVIDER' | 'AUDITED_MERCHANT' | 'AUDITED_FINANCE'; reference: string }> }>;
export type JournalLine = Readonly<{ book: 'PLATFORM' | 'EXTERNAL_MEMO'; currency: 'EGP'; vendorOrderId: string; account: string; side: 'DEBIT' | 'CREDIT'; amountPiasters: number }>;
const max = 2147483647;
const modes: Record<FundingMode, readonly Flow[]> = {
  RIDER_COD: ['RIDER_TO_MERCHANT', 'CUSTOMER_TO_RIDER'],
  CUSTOMER_DIRECT: ['CUSTOMER_TO_MERCHANT'],
  PLATFORM_MERCHANT: ['CUSTOMER_TO_PLATFORM', 'PLATFORM_TO_MERCHANT'],
  PLATFORM_RIDER: ['CUSTOMER_TO_PLATFORM', 'RIDER_TO_MERCHANT', 'PLATFORM_TO_RIDER'],
};
function money(value: number, positive = false) { if (!Number.isSafeInteger(value) || value < (positive ? 1 : 0) || value > max) throw new RangeError('Invalid integer piasters'); return value; }
function id(value: string) { if (typeof value !== 'string' || !value.trim() || value !== value.trim() || value.length > 128) throw new RangeError('Invalid identifier'); }
function intentCheck(intent: Intent) {
  id(intent.orderId); id(intent.vendorOrderId); money(intent.expectedPiasters); money(intent.orderVersion);
  if (intent.currency !== 'EGP' || intent.isSandbox !== true || !Object.hasOwn(modes, intent.mode)) throw new RangeError('Sandbox EGP intent required');
}
function transferCheck(intent: Intent, transfer: Transfer) {
  id(transfer.id); money(transfer.amountPiasters, true);
  if (transfer.vendorOrderId !== intent.vendorOrderId || transfer.currency !== intent.currency || transfer.isSandbox !== true || !modes[intent.mode].includes(transfer.flow) || !['CLAIMED', 'PENDING', 'REJECTED', 'VERIFIED'].includes(transfer.state)) throw new RangeError('Conflicting funding direction or scope');
  if (transfer.state === 'VERIFIED') {
    const proof = transfer.verification;
    if (!proof || !['SANDBOX_PROVIDER', 'AUDITED_MERCHANT', 'AUDITED_FINANCE'].includes(proof.method)) throw new RangeError('A claim/image/chat cannot verify funds');
    id(proof.reference);
    if (proof.method === 'AUDITED_MERCHANT' && !['CUSTOMER_TO_MERCHANT', 'RIDER_TO_MERCHANT'].includes(transfer.flow)) throw new RangeError('Merchant cannot verify platform funds or rider reimbursement');
  } else if (transfer.verification) throw new RangeError('Unverified transfer cannot carry verification');
}
const fingerprint = (t: Transfer) => JSON.stringify([t.vendorOrderId, t.currency, t.flow, t.amountPiasters, t.state, t.isSandbox, t.verification?.method, t.verification?.reference]);

/** Ordered immutable facts, not mutable receipt claims. Exact duplicate IDs are
 * ignored, conflicting IDs/reused verification references are rejected. Future
 * persistence must enforce the equivalent uniqueness across all arrangements.
 */
export function projectFunding(intent: Intent, transfers: readonly Transfer[]) {
  intentCheck(intent);
  const seen = new Map<string, string>(), references = new Set<string>();
  const amounts: Record<Flow, number> = { RIDER_TO_MERCHANT: 0, CUSTOMER_TO_RIDER: 0, CUSTOMER_TO_MERCHANT: 0, CUSTOMER_TO_PLATFORM: 0, PLATFORM_TO_MERCHANT: 0, PLATFORM_TO_RIDER: 0 };
  let hasUnverifiedClaims = false;
  for (const transfer of transfers) {
    transferCheck(intent, transfer);
    const prior = seen.get(transfer.id), hash = fingerprint(transfer);
    if (prior !== undefined) { if (prior !== hash) throw new RangeError('Transfer ID reused with different facts'); continue; }
    seen.set(transfer.id, hash);
    if (transfer.state !== 'VERIFIED') { if (transfer.state !== 'REJECTED') hasUnverifiedClaims = true; continue; }
    const ref = transfer.verification!.reference;
    if (references.has(ref)) throw new RangeError('Verification reference reused'); references.add(ref);
    amounts[transfer.flow] = money(amounts[transfer.flow] + transfer.amountPiasters);
    const merchant = amounts.RIDER_TO_MERCHANT + amounts.CUSTOMER_TO_MERCHANT + amounts.PLATFORM_TO_MERCHANT;
    if (merchant > intent.expectedPiasters || amounts.CUSTOMER_TO_PLATFORM > intent.expectedPiasters) throw new RangeError('Overfunded goods; reconciliation required');
    if (amounts.CUSTOMER_TO_RIDER + amounts.PLATFORM_TO_RIDER > amounts.RIDER_TO_MERCHANT) throw new RangeError('No verified rider advance to reimburse');
    if (amounts.PLATFORM_TO_MERCHANT + amounts.PLATFORM_TO_RIDER > amounts.CUSTOMER_TO_PLATFORM) throw new RangeError('Payout lacks verified platform funding');
  }
  const merchantReceivedPiasters = amounts.RIDER_TO_MERCHANT + amounts.CUSTOMER_TO_MERCHANT + amounts.PLATFORM_TO_MERCHANT;
  const riderReimbursementDuePiasters = amounts.RIDER_TO_MERCHANT - amounts.CUSTOMER_TO_RIDER - amounts.PLATFORM_TO_RIDER;
  const platformGoodsLiabilityPiasters = amounts.CUSTOMER_TO_PLATFORM - amounts.PLATFORM_TO_MERCHANT - amounts.PLATFORM_TO_RIDER;
  const customerGoodsDuePiasters = intent.expectedPiasters - (intent.mode === 'RIDER_COD' ? amounts.CUSTOMER_TO_RIDER : intent.mode === 'CUSTOMER_DIRECT' ? amounts.CUSTOMER_TO_MERCHANT : amounts.CUSTOMER_TO_PLATFORM);
  return Object.freeze({
    vendorOrderId: intent.vendorOrderId, merchantReceivedPiasters,
    merchantDuePiasters: intent.expectedPiasters - merchantReceivedPiasters,
    riderAdvanceRemainingPiasters: ['RIDER_COD', 'PLATFORM_RIDER'].includes(intent.mode) ? intent.expectedPiasters - amounts.RIDER_TO_MERCHANT : 0,
    riderReimbursementDuePiasters, platformGoodsLiabilityPiasters, customerGoodsDuePiasters,
    customerCodGoodsDuePiasters: intent.mode === 'RIDER_COD' ? customerGoodsDuePiasters : 0,
    hasUnverifiedClaims,
    goodsSettled: !hasUnverifiedClaims && merchantReceivedPiasters === intent.expectedPiasters && riderReimbursementDuePiasters === 0 && platformGoodsLiabilityPiasters === 0 && customerGoodsDuePiasters === 0,
  });
}

/** One verified transfer, two balanced entries per book. This is a proposed
 * journal, not a database write or proof of a payment. Delivery fee, commission,
 * refunds, chargebacks and own-platform advances require separate event types.
 */
export function transferJournal(intent: Intent, transfer: Transfer, priorTransfers: readonly Transfer[] = []) {
  intentCheck(intent); transferCheck(intent, transfer);
  if (transfer.state !== 'VERIFIED') throw new RangeError('Only verified facts may produce journal entries');
  projectFunding(intent, [...priorTransfers, transfer]);
  const lines: JournalLine[] = [];
  const pair = (book: JournalLine['book'], debit: string, credit: string) => {
    for (const [side, account] of [['DEBIT', debit], ['CREDIT', credit]] as const) lines.push(Object.freeze({ book, side, account, amountPiasters: transfer.amountPiasters, currency: 'EGP', vendorOrderId: intent.vendorOrderId }));
  };
  switch (transfer.flow) {
    case 'RIDER_TO_MERCHANT': pair('EXTERNAL_MEMO', 'MERCHANT_GOODS_RECEIPTS', 'RIDER_ADVANCES'); break;
    case 'CUSTOMER_TO_MERCHANT': pair('EXTERNAL_MEMO', 'MERCHANT_GOODS_RECEIPTS', 'CUSTOMER_DIRECT_GOODS'); break;
    case 'CUSTOMER_TO_RIDER': pair('EXTERNAL_MEMO', 'RIDER_ADVANCES', 'CUSTOMER_GOODS_REIMBURSEMENTS'); break;
    case 'CUSTOMER_TO_PLATFORM': pair('PLATFORM', 'SANDBOX_PSP_CLEARING', 'GOODS_FUNDS_HELD'); break;
    case 'PLATFORM_TO_MERCHANT': pair('PLATFORM', 'GOODS_FUNDS_HELD', 'SANDBOX_PSP_CLEARING'); pair('EXTERNAL_MEMO', 'MERCHANT_GOODS_RECEIPTS', 'PLATFORM_GOODS_SETTLED'); break;
    case 'PLATFORM_TO_RIDER': pair('PLATFORM', 'GOODS_FUNDS_HELD', 'SANDBOX_PSP_CLEARING'); pair('EXTERNAL_MEMO', 'RIDER_ADVANCES', 'PLATFORM_RIDER_REIMBURSEMENTS'); break;
  }
  assertBalanced(lines);
  return Object.freeze({ orderId: intent.orderId, vendorOrderId: intent.vendorOrderId, currency: 'EGP' as const, isSandbox: true as const, transferId: transfer.id, lines: Object.freeze(lines) });
}
export function assertBalanced(lines: readonly JournalLine[]) {
  if (!Array.isArray(lines) || lines.length < 2) throw new RangeError('Journal needs balanced entries');
  const totals = new Map<string, bigint>();
  for (const line of lines) {
    id(line.vendorOrderId); id(line.account); money(line.amountPiasters, true);
    if (line.currency !== 'EGP' || !['PLATFORM', 'EXTERNAL_MEMO'].includes(line.book) || !['DEBIT', 'CREDIT'].includes(line.side)) throw new RangeError('Invalid journal dimension');
    const key = JSON.stringify([line.book, line.currency, line.vendorOrderId]);
    totals.set(key, (totals.get(key) ?? 0n) + BigInt(line.amountPiasters) * (line.side === 'DEBIT' ? 1n : -1n));
  }
  if ([...totals.values()].some(value => value !== 0n)) throw new RangeError('Unbalanced book/currency/vendor');
}
/** Compensates arithmetic only; caller must authorize and uniquely persist the
 * reversal. This does not mean customer or merchant actually received a refund.
 */
export function compensatingLines(lines: readonly JournalLine[]) {
  assertBalanced(lines);
  return Object.freeze(lines.map(line => Object.freeze({ ...line, side: line.side === 'DEBIT' ? 'CREDIT' as const : 'DEBIT' as const })));
}
export function summarizeGoods(intents: readonly Intent[], transfers: readonly Transfer[]) {
  const vendors = new Set<string>(); let orderId: string | undefined;
  for (const intent of intents) { intentCheck(intent); if (vendors.has(intent.vendorOrderId) || (orderId !== undefined && intent.orderId !== orderId)) throw new RangeError('Duplicate vendor or mixed master orders'); vendors.add(intent.vendorOrderId); orderId = intent.orderId; }
  if (!intents.length || transfers.some(t => !vendors.has(t.vendorOrderId))) throw new RangeError('Missing or unrelated arrangement');
  // Group once: no quadratic vendor scan and no arbitrary store-count cap.
  const grouped = new Map<string, Transfer[]>();
  const ids = new Set<string>(), refs = new Set<string>();
  for (const transfer of transfers) {
    if (ids.has(transfer.id)) throw new RangeError('Duplicate transfer in master projection'); ids.add(transfer.id);
    if (transfer.state === 'VERIFIED' && transfer.verification) { const ref = transfer.verification.reference; if (refs.has(ref)) throw new RangeError('Verification cannot fund two vendors'); refs.add(ref); }
    const group = grouped.get(transfer.vendorOrderId) ?? []; group.push(transfer); grouped.set(transfer.vendorOrderId, group);
  }
  const vendorsState = intents.map(intent => projectFunding(intent, grouped.get(intent.vendorOrderId) ?? []));
  const sum = (key: 'customerCodGoodsDuePiasters' | 'platformGoodsLiabilityPiasters' | 'riderReimbursementDuePiasters') => vendorsState.reduce((total, row) => { const value = total + row[key]; if (!Number.isSafeInteger(value)) throw new RangeError('Master total overflow'); return value; }, 0);
  return Object.freeze({ vendors: Object.freeze(vendorsState), customerCodGoodsDuePiasters: sum('customerCodGoodsDuePiasters'), platformGoodsLiabilityPiasters: sum('platformGoodsLiabilityPiasters'), riderReimbursementDuePiasters: sum('riderReimbursementDuePiasters'), goodsSettled: vendorsState.every(row => row.goodsSettled) });
}
