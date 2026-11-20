# Security and compliance checklist

Phase 1 implements server-owned roles, explicit region/branch grants, object ownership, salted scrypt passwords, hashed opaque sessions, session expiry/revocation and generic login failures. Initial accounts are created only by a trusted local operator. Identity and region/vendor/branch mutations produce transactional audit events; management mutations also use actor-scoped idempotency receipts. See `DATABASE.md` and `API_CONTRACT.md` for exact guarantees and limitations. Production authentication still needs phone verification/recovery, privileged MFA, shared rate limiting, reviewed proxy/TLS configuration and operational monitoring. No financial or location-tracking writes are enabled yet.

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
