export const fundingTermsVersion = 'SANDBOX_GOODS_V1';
export const fundingRails: Readonly<Record<string, string>> = Object.freeze({ RIDER_COD: 'CASH_ON_DELIVERY', CUSTOMER_DIRECT: 'SANDBOX_MANUAL', PLATFORM_MERCHANT: 'SANDBOX_PSP', PLATFORM_RIDER: 'SANDBOX_PSP' });
export const fundingDirections: Record<string, { customerGoodsPayee: string; merchantInitialPayer: string; riderReimbursedBy: string | null; platformGoodsCustody: boolean }> = {
 RIDER_COD: { customerGoodsPayee: 'RIDER', merchantInitialPayer: 'RIDER', riderReimbursedBy: 'CUSTOMER', platformGoodsCustody: false },
 CUSTOMER_DIRECT: { customerGoodsPayee: 'MERCHANT', merchantInitialPayer: 'CUSTOMER', riderReimbursedBy: null, platformGoodsCustody: false },
 PLATFORM_MERCHANT: { customerGoodsPayee: 'PLATFORM', merchantInitialPayer: 'PLATFORM', riderReimbursedBy: null, platformGoodsCustody: true },
 PLATFORM_RIDER: { customerGoodsPayee: 'PLATFORM', merchantInitialPayer: 'RIDER', riderReimbursedBy: 'PLATFORM', platformGoodsCustody: true },
};
