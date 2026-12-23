/**
 * Discount arithmetic for promotions (F10.6). Integer piasters only; every division rounds DOWN (floor), so a customer
 * never gets a piaster more than the rule says and the funder never pays one more. A goods discount never exceeds the
 * goods it applies to, and a delivery discount never exceeds the delivery fee.
 */
export type PromotionRule = {
  kind: 'FIXED_GOODS' | 'PERCENT_GOODS' | 'DELIVERY_FEE';
  amountPiasters: number | null;
  percentBps: number | null;
  maxDiscountPiasters: number | null;
};
export type Discount = { goodsDiscountPiasters: number; deliveryDiscountPiasters: number };

/** floor(amount × bps / 10000), exact for any 32-bit amount. */
export const percentOf = (amount: number, bps: number): number => Number(BigInt(amount) * BigInt(bps) / 10000n);

/**
 * The most a shop's discount takes off its goods on a real cash order: at least one piaster stays, like the lowest price
 * of a product. The handover at the shop is the Rider's payment, and there is no payment of nothing.
 */
export const mostOff = (goodsPiasters: number): number => Math.max(0, goodsPiasters - 1);

/**
 * `goodsPiasters` is the goods the promotion applies to: the whole cart, or one shop's goods for a shop promotion.
 * `deliveryFeePiasters` is the quoted fee, or null before there is a quote (a delivery discount is then unknown).
 * `realOrder`: the Rider pays the shop in cash, so the discount leaves something to pay (mostOff).
 */
export function discountFor(rule: PromotionRule, goodsPiasters: number, deliveryFeePiasters: number | null, realOrder = false): Discount & { deliveryNeedsQuote: boolean } {
  const most = realOrder ? mostOff(goodsPiasters) : goodsPiasters;
  if (rule.kind === 'FIXED_GOODS') return { goodsDiscountPiasters: Math.min(rule.amountPiasters!, most), deliveryDiscountPiasters: 0, deliveryNeedsQuote: false };
  if (rule.kind === 'PERCENT_GOODS') return { goodsDiscountPiasters: Math.min(percentOf(goodsPiasters, rule.percentBps!), rule.maxDiscountPiasters!, most), deliveryDiscountPiasters: 0, deliveryNeedsQuote: false };
  if (deliveryFeePiasters === null) return { goodsDiscountPiasters: 0, deliveryDiscountPiasters: 0, deliveryNeedsQuote: true };
  const raw = rule.amountPiasters !== null ? rule.amountPiasters : Math.min(percentOf(deliveryFeePiasters, rule.percentBps!), rule.maxDiscountPiasters ?? deliveryFeePiasters);
  return { goodsDiscountPiasters: 0, deliveryDiscountPiasters: Math.min(raw, deliveryFeePiasters), deliveryNeedsQuote: false };
}

/**
 * Why a code cannot be used. OTHER_REGION is never shown to a customer: a code from another region answers NOT_FOUND,
 * so nobody learns that it exists elsewhere. It is kept for staff tools and logs. NOT_FOR_REAL_ORDERS: a code that only
 * sandbox orders may take (platform-funded or delivery-fee), asked about for a real cash order.
 */
export const promotionReasons = ['NOT_FOUND', 'NOT_STARTED', 'EXPIRED', 'MIN_TOTAL', 'LIMIT_REACHED', 'CUSTOMER_LIMIT', 'OTHER_REGION', 'OTHER_BRANCH', 'PAUSED', 'NOT_FOR_REAL_ORDERS'] as const;
export type PromotionReason = (typeof promotionReasons)[number];

/** Upper case, trimmed; letters, digits and dashes, 3 to 32 characters. */
export function normalizeCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return /^[A-Z0-9][A-Z0-9-]{2,31}$/.test(code) ? code : null;
}
