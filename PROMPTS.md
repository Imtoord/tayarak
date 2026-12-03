> **Historical. Phase plans and first prompts are kept as a record only. Current work is in [docs/CURRENT_STATE.md](docs/CURRENT_STATE.md).**

# Copy/paste first message to Codex

## First task (Phase 1)

```
You are coding the Egyptian delivery platform طيارك (Tayarak).
You are working in the Imtoord/tayarak repository. Read AGENTS.md, README.md, PLANS.md,
then docs/BRAND.md, docs/PRODUCT.md, docs/ARCHITECTURE.md, docs/DOMAIN_MODEL.md,
docs/WORKFLOWS.md, docs/SETTLEMENTS_AND_RETURNS.md, docs/ADMIN_DASHBOARD.md
and docs/DECISIONS.md before you change code.

Implement ONLY Phase 1 from PLANS.md, in small verified steps.
First inspect and run existing repo checks. Report failures truthfully.
Validate the Prisma draft, create an initial PostgreSQL migration,
add a secure database integration and the initial identity/region/merchant
model. Tests must cover master-order relationships for 1, 4 and 30 vendor
suborders. Do not implement real transfers, rider refunds, or GPS routing yet.

The critical invariants are: a master order can include unlimited
vendors; rider pays merchant directly; customer may request whole-order
cancellation anytime but actual item refunds require verification;
independent rider commission is settled weekly or monthly; the quoted
delivery price depends on selected vehicle type.

Update docs as needed, ensure authentication is not faked and object-level permissions for new
endpoints, and finish with a summary of changes, tests actually run,
remaining risks, and exact commands to start locally.
```

## Later prompts
- Phase 2: "Implement only Phase 2 in docs/MVP_PHASES.md, adding transaction-safe many-vendor checkout, a state machine and idempotency. Test 1/4/30 vendor orders."
- Phase 3: "Implement only Phase 3, with route provider interface, verified meters, customer-selected eligible vehicle type and immutable admin tariff snapshots."
- Phase 5: "Implement only Phase 5, ensuring full-order cancellation after partial merchant pickups and separately verified merchant-to-rider refunds."
