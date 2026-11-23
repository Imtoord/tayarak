# C3g4: independent platform collection as a sandbox liability

The canonical incoming workflow now supports CUSTOMER_TO_PLATFORM for PLATFORM_MERCHANT and PLATFORM_RIDER, in addition to the direct/rider flows documented in SANDBOX_DIRECT_CONFIRMATION.md and SANDBOX_RIDER_CONFIRMATION.md. This is synthetic receipt recording only. There is no public provider webhook, payment initiation, bank network request, outgoing platform instruction, automatic settlement, fee, commission or refund. All existing isolated-test/finance-write/mock-provider gates remain mandatory and disabled in normal fixtures/production.

## Separate actors and exact scope

The customer submits the existing unverified claim against immutable consent and goods value. A current regional FINANCE/ADMIN or global SUPER_ADMIN independently acknowledges the exact amount/version using the existing acknowledgement route/body. A different currently authorized finance actor consumes the separately signed exact mock event through sandbox-confirmation. Neither the payer nor the acknowledging actor can be the confirming actor. An acknowledgement alone writes no transfer/journal or balance. The finance portal requires an explicit receipt checkbox and preserves the exact action/key/body on uncertain transport; it exposes no signing key or direct confirmation shortcut.

Signed events retain C3g1 compact canonical UTF-8 JSON, HMAC-SHA256, positive integer EGP principal, claim/intent/customer identity, trusted-server-clock freshness and global event/digest replay rules. Flow is CUSTOMER_TO_PLATFORM, payerKind=CUSTOMER with the consented customer User ID, payeeKind=PLATFORM and payeeId exactly TAYARAK_SANDBOX_PLATFORM. This constant is a synthetic party identifier, not an actual account/wallet/bank destination. Wrong payees/encodings/signatures fail before posting. No actual secrets or private provider payloads are returned by claim/finance DTOs.

The parent/intent-serialized transaction reloads current customer/consent/order/claim and payee/finance scope, refuses cancellation/withdrawal/rejection/compensation holds, and checks the exact existing customer-to-platform sum plus the new amount against immutable goods value. This cap is independent of merchant receipts: a previously verified out-of-pocket rider advance does not reduce the amount the customer agreed to send to the platform. Concurrent partial claims cannot overcollect. Receipt, transfer, exact balanced journal, terminal claim, audit and actor-command receipt commit atomically. Current regional grant/active-role loss by the acknowledging actor blocks a new confirmation; historical exact replay remains scoped and subject to the existing freshness window.

## Books and user-visible state

Collection posts PLATFORM debit SANDBOX_PSP_CLEARING and credit GOODS_FUNDS_HELD. It creates a merchandise liability, not revenue, commission, a paid merchant or a recovered rider advance. Platform-to-merchant/rider transfer count remains zero until future separately approved server instructions are implemented. Existing rider cash reservations remain conservative and unchanged by platform-held money. Customer and finance metadata can show the synthetic confirmed claim while goodsSettled and financiallyComplete remain false when merchant/rider/fee obligations are unresolved. The projection marker is now CANONICAL_SANDBOX_INCOMING_ONLY, replacing the obsolete claimWorkflow=NOT_IMPLEMENTED; feeSettlement remains NOT_IMPLEMENTED.

Current-payee hints are role/object scoped. acknowledgedByPayee is generic and acknowledgedByMerchant stays false for platform receipts. Merchant panels never discover customer-to-platform claims, and rider panels only read their already accepted scoped claims. The portal labels platform receipts separately from merchant receipt acknowledgement and says that platform collection does not authorize spending.

## Migration15 and rollback

20261122063000_platform_collection replaces the supported-context/payee/confirmation trigger functions with four-flow guards, retaining all existing identity, canonical recovery, exact journal, terminal event and current authority checks. No new table, client dependency, backfill or financial row. Existing migrations are unchanged; nine financial tables remain append-only. Apply dev/test migrations and verify schema/drift normally.

Prefer a forward correction. Any rollback requires consumers disabled, backup/checksum/count review, and a maintenance migration restoring the prior three-flow functions and Prisma history consistently. Platform confirmation history must not be deleted or reclassified to make rollback possible; retain and reconcile it through reviewed accounting workflows. No automatic rollback, public ledger deletion, trigger bypass or applied migration edit was run.

## Verification and continuation

Real isolated-schema HTTP/PostgreSQL tests cover exact platform liability/journal accounts; no payouts/revenue; independent current finance acknowledgement and confirmation; self-confirmation denial; foreign/revoked grants and wrong payee signatures; concurrent overcollection; cancellation/withdrawal; and full platform collection after a partial rider advance without offsetting either obligation. Full regression/final build/cleanup counts are in AUTONOMOUS_EXECUTION. Native clients are unchanged from C3g3; no new Android/browser/real-provider verification is implied.

Next C3g5 must create immutable outgoing instructions on the server with exact beneficiary binding, reserved available platform funds, versioned independent approval, signed mock execution receipts, beneficiary acknowledgement, unique replay/atomic journals, cancellation/hold/failure/partial-payment races and no payer-claim shortcut. Then fees/commission/refund/custody workflows and remaining C–G. Real marketplace custody/PSP/KYC/legal and owner launch gates remain separate and off.

## C3g5 follow-up

Server-created immutable outgoing instructions now support exact beneficiary/fund reservations and independent versioned review, with technical20-minute expiry and no execution or money posting. See [SANDBOX_OUTGOING_INSTRUCTIONS.md](SANDBOX_OUTGOING_INSTRUCTIONS.md). Separate execution-start/outcome/beneficiary verification remains mandatory before any payout capability.
