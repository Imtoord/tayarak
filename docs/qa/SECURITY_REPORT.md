# Security report

The canonical findings and their current state are in [../production/SECURITY_REVIEW.md](../production/SECURITY_REVIEW.md) ("Finding status"). This page lists what the gap plan (2026-12-08 and 09) added, and how each is tested. Everything was tested locally against synthetic data; nothing ran against a server or an outside service.

| Area | What changed | Test |
|---|---|---|
| Sessions | Administrators list an account's sessions and end them all, with a reason, audited; never their own account, only in their regions | `apps/api/test/accounts.test.mjs` |
| Audit trail (SEC-08) | Every audit row written through HTTP keeps the caller's network prefix (IPv4 /24, IPv6 /48, never the full address) and user agent | `apps/api/test/audit-origin.test.mjs` |
| Passwords (SEC-22) | A new password refuses invisible characters, fewer than 5 different characters, keyboard and alphabet runs, the most common long passwords and the person's own phone number; sign-in is unchanged | `accounts.test.mjs` |
| Old money tables (SEC-02) | All seven unused money tables are read-only for the app login | `apps/api/test/db-roles.test.mjs` |
| Real-order chat | Off until `LIVE_CHAT_ENABLED`; the same party checks as the sandbox; a stranger, another shop of the same order and a shop in the Rider conversation are refused | `apps/api/test/live-cod.test.mjs` |
| Notices | A real-order notice reaches only its audience; reading or marking someone else's notice answers 404 | `live-cod.test.mjs` |
| Returns | Only the order's customer asks; only staff of the region decide; only the shop of that part confirms; the database refuses skipped steps and changed goods | `apps/api/test/live-returns.test.mjs` |
| Ledger export | Finance and admins of the region only; at most 5000 rows; 30 an hour; every export audited; formula-safe CSV | `live-returns.test.mjs`, `apps/admin/test/live-ledger.test.mjs` |
| Push | Payload is the title and ids only; the FCM key file stays on the server; `fake` refused outside tests | `apps/api/test/push.test.mjs` |
| Catalog import | Only the branch's own staff; one transaction; at most 500 rows; refused rows never half-applied; formula-safe export | `apps/api/test/catalog-import.test.mjs`, `apps/admin/test/catalog-csv.test.mjs` |
| Admin search | Administrators of one region only, 60 a minute, every search audited | `apps/api/test/global-search.test.mjs` |
| Join requests | Public form limited per address and per phone, a hidden robot field, the same answer whatever the phone; staff of the region only | `apps/api/test/join-requests.test.mjs` |
| Region pause | Administrators of the region only; audited; refuses only new real orders | `live-cod.test.mjs` |
| Repository guards | `scripts/check_repo.py` now refuses: a production setting compose does not pass, merge conflict markers, an unreviewed DROP in a new migration, a test or script file that does not parse | `scripts/local-ci.test.mjs`, the repo checks |

Not done here, and why:
- Breached-password service (SEC-22 remainder): sends a hash prefix outside; owner decision.
- Proxy rate limit (SEC-06 remainder): needs a custom Caddy build on the server.
- SMS provider (SEC-03): owner decision D5.
- Certificate pinning (SEC-23): accepted for the pilot.
