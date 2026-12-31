---
name: tayarak-security
description: Use when a Tayarak change touches authentication, authorization, sessions, personal data, location, uploads, secrets, rate limits or logging, or for a security review.
---

# Tayarak security

Baseline: `docs/production/SECURITY_REVIEW.md` (SEC-xx) and `docs/production/PRODUCTION_AUDIT.md`.

- Object-level authorization on every read and write; region scoping for staff; branch grants for merchants. Extend `test/order-isolation.test.mjs`.
- Sessions: 15-minute access token, rotating refresh token with reuse detection, staff sign in with the password alone unless `IDENTITY_STAFF_MFA_REQUIRED=true` (owner, 31 December 2026).
- Location: Rider position only while online and only to the order's own customer, rounded, only while fresh (`order-tracking.ts`). Never log raw coordinates; the logger redacts phones, tokens, codes and coordinates.
- Secrets only in ignored `.env` / `deploy/.env.prod`; never in `NEXT_PUBLIC_*`, `--dart-define`, logs, screenshots or docs. The Protomaps key stays on the server.
- Sandbox gates need their own flag **and** `NODE_ENV=test` **and** a `_test` database; startup refuses sandbox flags otherwise. Never relax a gate to make a test pass.
- Account enumeration: same answer for known and unknown phones.
- Defensive testing only, against the local synthetic environment.

## Check
Add a failing test first, fix, rerun the file, then the full local CI with `ROLES_ADMIN_DATABASE_URL` set so `db-roles` really runs.
