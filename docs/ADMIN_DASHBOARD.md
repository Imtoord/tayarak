# طيارك — Admin Console Specification (design, not implemented)

## Roles and permissions
- SUPER_ADMIN: configure service centers, tariffs, vehicle types, users, audit logs.
- ADMIN / OPS: merchant approvals, service areas, dispatch, orders and cancellations.
- FINANCE: rider commission statements, cash/digital reconciliation, merchant-refund disputes.
- SUPPORT: limited order/ticket actions; customer and GPS data must be permission-scoped.
- MERCHANT: branch-specific orders and products only.
- RIDER: only own trips, payouts, merchant payments, refunds and settlements.

Every write needs server authorization, object ownership / region scoping, actor ID, timestamp, reason and immutable audit event. An INACTIVE rider cannot receive new jobs; deal with existing trip safely before suspension.

## Core screens
1. Overview: today/week/month orders, completed trips, gross delivery fees, commission accrued/paid, pending merchant refunds, disputed cases; charts by service area and vehicle class.
2. Orders: master order, unlimited vendor suborders, picked-up/ready status, route stops, delivery quote, timeline, cancellation and return states, payment verification.
3. Customers: profile, addresses with minimum required access, completed/canceled orders, tickets; no blanket disclosure of precise GPS or prescriptions.
4. Vendors: store, branch, category, owner, status, products, menus, availability, acceptance/prepare time, returns and payments confirmed to riders.
5. Riders: complete profile, vehicle class, ACTIVE/INACTIVE/SUSPENDED, assigned/completed/canceled trips, distance, accepted merchant payments, returns and refunded principal, weekly/monthly commission statements.
6. Rider profile detail: trip history, earnings, fees, platform commission, prior settlements, outstanding balance, monthly vs weekly period, performance, activity log.
7. Pricing: per-region per-vehicle base, per-started-km, extra pickup stop, minimum, commission basis points, effective date and immutable historical versions.
8. Dispatch: rider availability, assigned trips, maps (consent), manual override with reason, route feasibility, unassigned jobs.
9. Cancellations & returns: whole-order cancellation request, per-store return case, proof of return, merchant acceptance/refusal, actual refunded amount, disputes and reconciliation.
10. Finance: delivery revenue vs merchant principal; **merchant principal is never platform revenue**; platform commission receivable, weekly/monthly settlement, reconciled receipts and append-only ledger.
11. Configuration: operating regions, vehicle eligibility, customer payment methods, COD default, notifications, staff roles and security logs.

## Rider KPIs and money terms (do not conflate)
- `completed_trips`: delivery trips, not necessarily number of merchants (one trip can contain many pickups).
- `delivered_master_orders`: completed customer checkouts.
- `vendor_pickups`: merchant stops paid/collected.
- `delivery_fees`: fees charged for delivered trips.
- `platform_commission_due`: commission percentage applied to eligible delivery fees, snapshotted at quote/accept.
- `rider_gross_delivery_earnings`: delivery fees before platform commission, independent of merchant product values.
- `rider_net_delivery_earnings`: delivery fees minus platform commission plus/minus agreed adjustments.
- `merchant_principal_advanced`: product money actually paid directly by rider to merchant.
- `merchant_principal_recovered`: cash collected from customer + actual refunds received from merchants, using separate sources.
- `at_risk_principal`: merchant purchases not yet recovered; requires documented dispute owner.
- `unpaid_commission`: prior commission due less payments posted to the platform.

No sample metric is permitted to appear as live data.

## Language and theme (F10.12, F13.1)

- The header of every portal screen, the sign-in page and the public pages (landing, privacy, terms, join,
  delete-account) have a language switch (العربية / English) and a theme switch (same as device / light / dark).
- Both choices are kept in cookies (`tayarak_lang`, `tayarak_theme`; one year, `SameSite=Lax`, nothing secret). The
  root layout reads them, so `<html lang dir data-theme>` is right on the first paint: `ar` + `rtl` by default, `en` +
  `ltr` for English. A change is applied in place without reloading, because a reload signs the person out.
- Arabic is the source text and the key, as in the apps: code writes `t('…')` with named placeholders, and the English
  is in `apps/admin/src/l10n/en/*.mjs`. Helpers in `src/app/*.mjs` keep returning Arabic built with `fill('… {x} …')`;
  the screen shows it through `t`, which recognises the template. Dates (Cairo time), numbers and EGP amounts are
  formatted per language (`12.50 ج.م` / `EGP 12.50`).
- `test/l10n-coverage.test.mjs` fails when any Arabic in the portal source is not shown through `t()` or has no
  English, or when two areas give the same Arabic different English. `test/theme-contrast.test.mjs` checks the colours
  of both themes against WCAG AA. The brand red `#E60012` is the fill of buttons, the sidebar and the hero in both
  themes (white text, 4.8:1); red text uses `#D40011` on light and a lighter red on dark.
- Maps keep their light basemap in the dark theme. Data from the API (shop names, notes, notification titles) is not
  translated, and a few dates the API sends only as Arabic text (`…Cairo` fields) stay Arabic in English.
