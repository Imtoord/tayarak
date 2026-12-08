---
name: tayarak-portal-design
description: Use for the Tayarak Next.js portal (apps/admin) — admin, finance, support and merchant pages, RTL layout, tables, charts, forms and accessibility.
---

# Tayarak portal

- Pages under `apps/admin/src/app/<route>/page.tsx`; navigation and role lists in `session-gate.tsx`. The API decides permissions; hiding a link is never the security.
- Logic that can be tested lives in `.mjs` helpers with `node:test` files in `apps/admin/test/`.
- Session is memory-only by design (a reload signs out); the token is a Bearer header, no cookies.
- Formatting: `ar-EG-u-nu-latn` (Arabic words, Western digits), amounts with `pounds()`/`formatEgp`. CSV downloads must neutralise formulas (see `sales-report.mjs`).
- Every page: one `h1`, `dir=rtl`, labelled fields and buttons, no horizontal scroll at 390 px. Empty, loading, error and "unavailable" states are explicit; a metric with no data is "مش متاح", never invented.
- Destructive or money actions show the consequence and ask for confirmation; two-person rules are enforced by the API.

## Check
```bash
corepack pnpm --filter @tayarak/admin test && corepack pnpm --filter @tayarak/admin build && corepack pnpm lint
node scripts/capture-portal.mjs   # pictures and page checks against the synthetic lab (Windows + Edge)
```
