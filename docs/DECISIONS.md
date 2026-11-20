# Architecture Decision Records — طيارك / Tayarak

## ADR-001: Modular monolith
Status: Accepted for pilot. NestJS API with clean modules, PostgreSQL transactions. No microservice split before operational need.

## ADR-002: One checkout / many vendors
Status: Accepted. MasterOrder, VendorOrder per branch, OrderItem. No vendor-count cap in data model.

## ADR-003: Independent riders + direct merchant payout
Status: Accepted. Rider pays vendor directly at pickup. Platform earns a percentage of delivery only. Weekly/monthly rider commission settlement.

## ADR-004: Vehicle-specific delivery quote
Status: Accepted. Bicycle/motorcycle/tuk-tuk/car; road-route km + extra pickup stops + rate schedule version. Vehicle must be suitable for cargo, traffic rules and route.

## ADR-005: Full master order cancellation
Status: Accepted. Customer may initiate cancellation anytime. Refund/returns are async and may be blocked by applicable item/merchant constraints; track disputed amounts openly.

## ADR-006: Payment methods
Status: Accepted. COD default; InstaPay/Vodafone Cash subject to verified receipt of funds; cash flow needs a separately approved policy before live digital payments.

## ADR-007: Location and system setup
Status: Provisional. Pilot in *one configurable markaz*; actual boundaries, name and service radius pending. UI language Arabic RTL. No unconfirmed location baked into source.

## ADR-008: Product name
Status: Accepted. Arabic name طيارك; English Tayarak; repository tayarak.

## ADR-009: Phase 1 identity boundary
Status: Accepted for development foundation. Trusted operators provision accounts and explicit region/branch grants; no public role selection or phone-only login. Passwords use salted scrypt and sessions use random opaque bearer tokens with only token hashes stored. Role, account activation and grants are checked against the database on every request. Production phone verification, recovery, privileged MFA, shared abuse protection and authentication UX remain later work. Region admins cannot modify global vendor identity shared with other regions; they can manage branches only in granted regions. Region/branch/vendor writes require an idempotency key and an audit reason.
