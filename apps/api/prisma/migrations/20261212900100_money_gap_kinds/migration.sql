-- Money gaps after delivery (docs/production/LEDGER.md, "Refunds, Rider fault and refused purchases"): five new cash
-- ledger kinds. Their own migration, because a value added to an enum cannot be used in the transaction that adds it;
-- the next migration's rules use them. No row changes.
ALTER TYPE "CashLedgerKind" ADD VALUE 'SHOP_CUSTOMER_REFUND';
ALTER TYPE "CashLedgerKind" ADD VALUE 'RIDER_FAULT_CHARGE';
ALTER TYPE "CashLedgerKind" ADD VALUE 'CUSTOMER_FEE_REFUND';
ALTER TYPE "CashLedgerKind" ADD VALUE 'RIDER_CHARGE_PAYMENT';
ALTER TYPE "CashLedgerKind" ADD VALUE 'ANYTHING_REFUSAL_REIMBURSEMENT';
