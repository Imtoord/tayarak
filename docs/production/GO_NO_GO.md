# Pilot go/no-go checklist (roadmap F9)

Every line needs evidence (a link to a CI run, a log, a screenshot or a signed note) before a real customer orders.
The owner signs the decision. "Built" in the repository is not the same as "verified in production".

## Owner decisions

| # | Decision | Where it is used |
|---|---|---|
| D2 | Routing: self-hosted OSRM (built) or a hosted API | `ROUTES_PROVIDER`, ROUTING.md |
| D3 | Launch region and boundary | `LIVE_COD_REGIONS`, the region in `/regions` |
| D4 | Fees and commission per vehicle, order cash limit, open orders per customer, unpaid commission, lost goods | `/pricing`, `LIVE_COD_*`, LIVE_COD.md |
| D5 | SMS provider, or staff-made customer accounts | `CUSTOMER_STAFF_ONBOARDING` |
| D6 | Android application IDs, upload key, Play account | ANDROID_RELEASE.md |
| D7 | Retention periods, legal texts | `RETENTION_*`, PRIVACY.md |
| D9 | Push notifications now or later | — (polling every 15 s while the app is open) |
| D12 | Who funds a discount; how it is booked against goods, delivery fee and commission; stacking; partial refunds | `PROMOTIONS_ACCOUNTING_APPROVED`, PROMOTIONS.md |
| D13 | Referral reward value, qualifying order, expiry, reversal; anti-abuse limits | `REFERRAL_REWARDS_APPROVED`, `REFERRAL_ATTACH_DAYS`, `REFERRAL_BURST_PER_DAY`, REFERRALS.md |

## Must be true before the first real order

- [ ] GitHub Actions running; the latest `main` CI is green (tests, images, security, mobile, Android bundle).
- [ ] Server rented; `deploy/compose.prod.yml` up with real domains and certificates; runbooks/deploy.md followed.
- [ ] Off-site backup copy configured; restore drill run on the server, with the time recorded.
- [ ] OSRM graphs built; `verify-routes.mjs` passed on 20–50 measured trips in the launch region at the agreed tolerance.
- [ ] Tariffs and commission set in `/pricing` for the region's vehicles.
- [ ] `LIVE_COD_*` set; staging run with one internal order end to end (cart → shop → dispatch → pay shop → handover → deliver → statement → commission payment confirmed by a second person).
- [ ] Cancellation rehearsed at each stage (before payment, after payment, after pickup), with the restock checked.
- [ ] Rider app on at least three real Android phones (old, new, low-memory): sign-in survives an app restart; position is shared only while online, with the notification; offers arrive.
- [ ] Customer app: address by GPS, real quote, order, cancel, confirm receipt.
- [ ] Shops trained on confirming the Rider's payment and handing over; Riders trained on paying exact amounts.
- [ ] Staff accounts with two-step sign-in; `/finance/live` used by two different people.
- [ ] Privacy policy and terms reviewed and published; Play data-safety answers match PRIVACY.md.
- [ ] Support: who answers, hours, and the escalation for disputes and lost goods.
- [ ] Incident contacts and the rollback plan rehearsed (runbooks/rollback.md, disable-region.md).
- [ ] Accountant reviewed LEDGER.md and the weekly statement.

## Stop rules during the pilot

Turn the region off (remove it from `LIVE_COD_REGIONS` and restart the API: runbooks/disable-region.md) when any of these happens:
- a cash discrepancy that is not explained within a day;
- a Rider or shop safety incident;
- the API is unavailable for more than 15 minutes;
- a privacy incident.
