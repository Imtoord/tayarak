# Owner decisions

This is the one list of decisions that only the owner (with the accountant or counsel where noted) can make.

Until a decision is made:
- the affected behaviour stays **off**;
- its setting has **no default**;
- startup refuses a half-filled setting, where there is one.

Engineers must not fill these in. D1–D10 come from PRODUCTION_ROADMAP.md, and GO_NO_GO.md tracks them for launch.

| # | Decision | Who | What stays off until then | Where it is set |
|---|---|---|---|---|
| D1 | Hosting provider, country and monthly budget | Owner | Staging and production servers | DEPLOYMENT_PLAN.md |
| D2 | Routing engine: self-hosted OSRM (built and documented) or a hosted API | Owner | Real road quotes (`ROUTES_PROVIDER` unset means no quote) | `ROUTES_PROVIDER`, `OSRM_ENDPOINTS`, ROUTING.md |
| D3 | Launch region and its exact boundary | Owner | Real orders (`LIVE_COD_REGIONS` empty) | `/regions`, `LIVE_COD_REGIONS` |
| D4 | Return window after delivery (`LIVE_RETURN_WINDOW_HOURS`) and who refunds a returned product; delivery fees and commission per vehicle; order cash limit; open orders per customer; shop answer time; accounting week; lost-goods and unpaid-commission rules | Owner + accountant | Real orders | `/pricing`, `LIVE_COD_*`, LIVE_COD.md |
| D5 | Pilot customer onboarding: SMS provider, or staff-made accounts | Owner | Self sign-up by SMS | `SMS_*`, `CUSTOMER_STAFF_ONBOARDING` |
| D6 | Final Android application IDs, who holds the upload key, Play account type | Owner | Signed release builds | ANDROID_RELEASE.md, `key.properties` (never in Git) |
| D7 | Retention periods (GPS, chat, support, receipts, challenges, logs) and account-deletion rules | Owner + counsel | Purging (each unset period deletes nothing) | `RETENTION_*`, PRIVACY.md |
| D8 | Data-protection licence, transfer permits, terms and privacy texts | Counsel | Public launch | `/privacy`, `/terms` |
| D9 | Push notifications (FCM) now or after the pilot | Owner | FCM (the apps poll while open) | — |
| D10 | Customer password minimum (now 15 characters) | Owner | — (the current value stays) | identity |
| D11 | How long after delivery a customer may rate a shop or Rider | Owner | Reviews (refused while unset) | `REVIEW_WINDOW_DAYS` |
| D12 | Coupons and promotions: who funds each discount (platform or merchant); accounting treatment of a discount against goods principal, delivery fee and commission; stacking rules | Owner + accountant | Applying any discount to a real order | to be added with the promotions slice |
| D13 | Referral and loyalty rewards: reward value, qualifying order, expiry, reversal | Owner + accountant | Granting any reward | to be added with the referrals slice |
| D14 | Product substitutions: may a replacement cost more than the original, and up to how much without asking the customer again | Owner | Price-changing substitutions | to be added with the substitutions slice |
| D15 | Scheduled orders: slot length, how far ahead, capacity per slot, whether stock is held until the slot | Owner | Scheduled orders | to be added with the scheduled-orders slice |
| D16 | Electronic tax invoicing (ETA) integration, if required for the business | Owner + accountant | Anything called an "invoice". The portal shows receipts only. | — |

## How to record a decision

1. Write the decision and its date in this table, or in the doc it points to.
2. Set the named settings on the server (never in Git), and restart the API. Startup refuses a half-filled setting.
3. Note it in EXECUTION_STATUS.md.
