# Structured finance exception review — C5a

C5b continuation: [connected review controls](FINANCE_EXCEPTION_REVIEW_CLIENT.md) add actor-specific action hints/global latest metadata/target echoes and tighten POST to `{expectedVersion,expectedReason,state,acknowledge:true}`. The displayed category must still match under the intent fence, or409 without consuming the command. The three-field introduction below describes C5a; current clients must send expectedReason. This remains administrative metadata with no financial-resolution authority.

Implemented: append-only sandbox financial **review metadata**, separate from monetary facts, provider evidence, beneficiary receipts and operational custody. It gives finance an audited history of investigation/escalation without introducing an administrative shortcut to clear disputed funds. No review state or record is referenced by funding budgets, cash calculations, financial projections, outgoing completion or hold resolution.

## Contract and authority

`GET /api/finance/arrangements/:id/review-history?before=VERSION` returns20 events newest version first, nextBefore or null, currentReason (independently derived now), isSandbox=true, financialEffect=false and holdReleased=false. Each event exposes only version/state/reason/createdAt UTC. A before cursor must identify an existing version for that exact authorized arrangement. Current active scoped FINANCE/ADMIN or SUPER_ADMIN, exact consent/customer/branch/regions, sandbox order and non-pharmacy origin are required. Repeatable-read history is followed by a fresh authority check before publishing it. No private actor, customer, proof/reference, bank or location data is returned.

`POST` on the same path requires the existing read/write sandbox gates, Idempotency-Key and exactly `{expectedVersion,state,acknowledge:true}`. ExpectedVersion0 opens the first event; later writes require the latest version. No amount, reason override, free text, beneficiary, user or region selector is accepted. This structured record needs no outgoing-provider flag/key, as it neither claims nor sends a payment. It still requires NODE_ENV=test and a separate `_test` database. Disabled503, invalid inputs400, forbidden/foreign/revoked403/404, stale/unsupported/no-current-exception409, per-actor/arrangement rate limit429.

One serializable transaction acquires the shared intent fence, rechecks current authority/current server-derived reason/latest version, appends an immutable event and audit, then creates the actor-key command receipt. Identical committed replay under current scope returns the historical action; changed key input409. The limit is20 successful events per actor/arrangement/hour, not an order/vendor-count limit. Exact replay remains available after the limit; another arrangement or authorized actor has its own budget. PostgreSQL independently enforces context, exact reason, actor/transaction, versions, states, rate and immutability. Normal invalid-state or self-review attempts are explicitly409 at the API as well as denied at SQL; no guard is disabled to obtain a friendlier response.

## States and factual reason precedence

The initial state must be OPENED. Later changed states are INVESTIGATING, AWAITING_EVIDENCE, AWAITING_BUSINESS_DECISION, REVIEWED_STILL_HELD. Repeating the same state and factual reason is rejected. A new reason may be recorded at the same investigation stage. REVIEWED_STILL_HELD requires a current reviewer different from the opening actor. It is not approval to release money or evidence. There is no RESOLVED, REFUNDED, SETTLED, CLEAR_HOLD or free-form disposition API.

| Current reason | Server fact |
| --- | --- |
| PROVIDER_EVIDENCE_CONFLICT | Any implicated outgoing attempt has immutable quarantine/contradictory definitive evidence. |
| COMPENSATION_UNRECONCILED | An arithmetic correction exists; not proof of an actual refund. |
| UNBOUND_FINANCIAL_FACTS | A transfer lacks an incoming canonical confirmation or outgoing final receipt. |
| LEGACY_MERCHANT_PAYMENT | A separate legacy merchant-payment record indicates possible goods payment. |
| BENEFICIARY_AUTHORITY_CHANGED | A still-unposted beneficiary receipt lost exact current authority or historical independence. A later staff change does not erase a valid already completed payment. |
| OUTGOING_RESULT_UNKNOWN | Existing signed outgoing evidence remains unknown. Ordinary newly started attempts without observations and clean success awaiting normal acknowledgement are not automatically disputes. |
| CANCELLED_GOODS_REVIEW | A whole-order cancellation request exists alongside recorded goods transfers; this is an intake condition, not a conclusion about liability, refunds or unresolved amount. |

CurrentReason uses this precedence and is not copied from an operator's description. A historical review event can remain OPENED even after legitimate later signed evidence, beneficiary acknowledgement and canonical posting resolve the original unknown. In that case currentReason can become null and no new review event is accepted without a current exception. The old review does not freeze otherwise valid money or claim funds are still disputed. Conversely a human-reviewed status does not clear any real financial hold. Current canonical finance reads remain authoritative.

## Storage, verification and continuation

Migration29 `20261123003000_finance_exception_review` adds one immutable composite intent/version table with explicit short relation/PK names, derived-reason helper and independent insert guards. No monetary schema/history is changed. Technical intent-fence increments support consistent concurrent decisions; they are not money. UTC dates remain canonical; future clients must format Africa/Cairo explicitly. No free text, attachments, external messages or medical ordering are introduced.

Eight PostgreSQL/HTTP cases cover exact concurrent-key intake/no financial effects, current scope/strict states, competing versions/independent review, all seven factual categories, separate provider/write gates and legitimate subsequent resolution, raw transaction/context/version/reason/immutability guards,21-row scoped history/rate/replay and grant loss after the snapshot. The initial test run found two routine denials surfaced500; explicit API conflict checks corrected them while retaining the SQL protections. Exact full-suite/build/migration/smoke/CI evidence is in the autonomous tracker.

Rollback closes review-write gates/removes the route and retains audit/event history. Never edit applied migrations, erase monetary/evidence/review history, replace stale receipts, or clear quarantined bank evidence. An empty owned disposable test schema can be recreated under the existing ownership checks; public immutable records cannot be purged as cleanup.

Next C5b connects a scoped finance review/history panel with exact retry/role/target/privacy controls. Actual audited financial resolution needs a concrete separately reviewed protocol for provider corrections, revoked-receipt replacement, compensating refunds/returns and loss responsibility; no such authority is inferred from this intake workflow. Custody/delivery, fees, commission/Cairo statements, security/device/backup validation and remaining C–G stay open. Real provider/KYC/legal/owner policies and Android/provider verification remain external gates. No real funds, sender, automatic merge or deployment.
