# Security and compliance checklist

Phase 3 constrains routing providers/profiles to server configuration, rejects incomplete/stale road data, bounds provider requests and customer quote creation, and binds immutable quote/cargo/money snapshots. Rider location requires consent, latest-location access is scoped, and acceptance rechecks current eligibility/capacity/cash under database locks. Cancellation revokes offers/freezes shared routes; there is no unsafe paid-goods handoff API. Live integration, retention/redaction, custody/proof/closure, geofence and distributed abuse controls still require verification before enabling real orders. Details: `PHASE3.md`.

Phase 1 implements server-owned roles, explicit region/branch grants, object ownership, salted scrypt passwords, hashed opaque sessions, session expiry/revocation and generic login failures. Initial accounts are created only by a trusted local operator. Identity and region/vendor/branch mutations produce transactional audit events; management mutations also use actor-scoped idempotency receipts. See `DATABASE.md` and `API_CONTRACT.md` for exact guarantees and limitations. Production authentication still needs phone verification/recovery, privileged MFA, shared rate limiting, reviewed proxy/TLS configuration and operational monitoring. No financial or location-tracking writes are enabled yet.

Phase 2 catalog writes enforce branch/region scope and explicit administrative product approval. Unapproved products and pharmacy flows are blocked from customer cart/order creation. Cart ownership is derived exclusively from the authenticated identity. Server prices, inventory and versions are rechecked transactionally; client prices, roles and quote flags are rejected. Live order creation is closed unless Phase 3 adds validated quotes; the sandbox requires test environment, explicit flag and a dedicated test database. Snapshot immutability is enforced in PostgreSQL. Customer cancellation requests are whole-order, ownership-checked and cannot execute refunds or erase pickup/delivery history. See `PHASE2.md` for all boundaries.

- Do not ship open admin endpoints; enforce authenticated role- and object-level authorization everywhere, with audit log for finance, suspension and price changes.
- Use secrets manager in production; no real tokens or wallet credentials in Git. Encrypt sensitive records in transit and at rest.
- Keep payment screenshots as untrusted evidence only; use validated reconciliation to confirm InstaPay/Vodafone Cash.
- Prevent fake delivered/picked-up/refunded flags: require authorized actions, timestamp and event history, and disputes/receipts where appropriate.
- GPS tracking only after user permission and when needed for service, scoped access, retention and deletion rules.
- Secure prescription attachments with private object storage, expiring signed access, restricted employee roles. Require licensed pharmacist review where applicable; comply with local regulations.
- Validate webhook signatures, ensure idempotency, log correlation IDs; never trust client quoted kilometers or totals.
- Rate-limit auth/checkout/payment/cancel, validate all inputs and avoid leaking user data in logs.
- Payment and settlement operations require double-entry-style reconciliation or equivalent immutable ledger proof and accounting review.
- Before public launch: consult qualified local counsel on pharmacy products, consumer cancellations, tax/merchant invoices, driver arrangements, data protection, digital payments, and returns.
