-- "Order anything" (docs/production/ANYTHING_ORDERS.md): two new cash ledger kinds. Their own migration, because a value
-- added to an enum cannot be used in the transaction that adds it; the next migration's rules use them.
ALTER TYPE "CashLedgerKind" ADD VALUE 'ANYTHING_GOODS_PURCHASE';
ALTER TYPE "CashLedgerKind" ADD VALUE 'ANYTHING_GOODS_COLLECTION';
