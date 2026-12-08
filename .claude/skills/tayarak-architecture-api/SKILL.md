---
name: tayarak-architecture-api
description: Use when designing or changing a Tayarak NestJS endpoint, module, DTO, background job or API contract in apps/api, or reviewing such a change.
---

# Tayarak API architecture

Modular monolith: `apps/api/src/<area>/` (commerce, cod, logistics, finance, identity, reviews, support, maps, management, telemetry). Controllers are plain `@Controller` classes registered in `app.module.ts`. The shared Dart SDK in `packages/tayarak_api/lib/tayarak_api.dart` and the portal must follow every contract change.

## Rules for every endpoint
- Authorize the role **and** the object (owner, branch grant, region scope). A stranger gets 404, a wrong role 403. Add the read path to `apps/api/test/order-isolation.test.mjs` when it reads an order.
- Writes: `Idempotency-Key` through `Mutations.run`, optimistic `version`, SERIALIZABLE transactions with the existing retry helper, `AuditLog` row for staff actions.
- Abuse-prone writes: `AttemptLimit(scope, max, message)` (PostgreSQL-backed, shared across instances).
- Validate input with the helpers in `src/validation.ts`; never accept client-computed money, distance or commission.
- Personal data responses: `Cache-Control: no-store`.
- New setting: read it through a `*-config.ts` with a startup check in `config.ts`, name it in `docs/SERVICES_AND_ENV.md` and pass it in `deploy/compose.prod.yml` (`scripts/check_repo.py` enforces both).
- Owner-decision behaviour (OWNER_DECISIONS.md D1–D16) stays off with no default.
- Workers run inside the leader-locked dispatch tick (`dispatch.ts leaderTick`), never one per instance.

## Check
```bash
cd apps/api && corepack pnpm build && node --env-file=../../.env --test test/<file>.test.mjs
```
New test files must be added to `test:integration` in `apps/api/package.json`.
