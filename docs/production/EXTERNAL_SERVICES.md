# External services for a low-cost launch

Phase F0, 5 December 2026, on `main` at `1f5e1be`. Nothing below has been purchased, subscribed to, configured or called. All prices, quotas and terms change: re-read the provider's own page on the day the owner activates anything, and record that date here.

**Evidence labels.**
- **Verified (web, date)**: checked against a public source on 5 December 2026. The sources are linked at the end.
- **Known**: a stable licence fact, such as an OSI licence of an open-source project.
- **Assumption**: not checked. The owner or counsel must confirm it.

## What the launch needs

The launch scope is Android, cash on delivery and one region.

| Need | Required for first launch? | Why |
|---|---|---|
| Hosting for API, portal, PostgreSQL | **Yes** | Nothing is deployed. Dockerfiles and `deploy/compose.prod.yml` exist but have never been run (see [DEPLOYMENT_PLAN.md](DEPLOYMENT_PLAN.md)) |
| TLS certificates | **Yes** | API and portal must be HTTPS; the apps refuse plain HTTP outside loopback (`packages/tayarak_api/lib/tayarak_api.dart:486-503`) |
| Road routing (distance matrix and ordered route) | **Yes** | Delivery fee must use road distance (AGENTS.md rule 10). Mock roads are refused outside test (`apps/api/src/logistics/routing.ts:47-48`) |
| Rider device GPS | **Yes** | Dispatch refuses a Rider without a recent position (`apps/api/src/logistics/dispatch.ts:53,137`). Uses the phone's own location service; no paid API |
| Customer location pin and address entry | **Yes** | Addresses are fixed synthetic points today (`packages/tayarak_api/lib/customer_quote.dart:66-69`) |
| Map display (basemap tiles) | Strongly recommended | Riders and customers see no streets today, only a coloured background (`apps/rider/lib/connected_rider.dart:861-900`) |
| Phone verification (OTP) | **Yes, or an owner-approved alternative** | Customer sign-up and recovery return 503 outside test (`apps/api/src/identity/accounts.ts:19-21,40`) |
| Push notifications | Recommended | Riders cannot hear a new offer while the app is in the background. Polling in the foreground can cover a small pilot |
| Error and crash tracking | **Yes (before real users)** | The API logs nothing except a startup failure (`apps/api/src/main.ts:26`) |
| Uptime monitoring and alerts | **Yes** | None exists |
| Off-site backup storage | **Yes** | Backups exist on the same host only (`deploy/backup`, WAL streaming and a daily base backup). No off-site copy |
| Payment provider (PSP) | **No** | Launch is cash on delivery only. Real payments stay blocked |
| Object storage for images | Optional (`MEDIA_STORAGE=r2`) | Approved product pictures can move to the owner's Cloudflare R2 bucket (free tier, no egress fees); the default keeps them in PostgreSQL. See MEDIA.md |
| Email | No | No flow sends email |
| Google Play publication | Yes, for the customer app | Owner-controlled account; see below |

## Options and recommendation per service

### 1. Hosting and database

| Option | Licence and commercial use | Cost | Notes |
|---|---|---|---|
| **One small VPS running Docker Compose: Caddy + API + portal + PostgreSQL** (recommended for pilot) | All components open source and allowed for commercial use: PostgreSQL (PostgreSQL Licence), Caddy (Apache-2.0), Node/Next (MIT) | Paid monthly by the owner. Assumption: a 2 vCPU / 4 GB server is the smallest sensible size | Lowest cost and full control. The owner is responsible for patching and backups. Data location matters for Egyptian data-protection law (see 9) |
| Managed PostgreSQL plus a small app host | Commercial service terms | Usually costs more than one VPS. Assumption | Gives point-in-time recovery without operating it. Worth it once real money volume grows |
| Free "always free" cloud tiers | Each provider's terms | Free | Assumption: such tiers can reclaim idle or suspicious instances and have no support. **Not recommended for production data** |

**Recommendation:** one VPS for the pilot, with off-site encrypted backups and a tested restore. Revisit managed PostgreSQL after the pilot. **Owner decisions:** the provider, the country of hosting and a monthly budget.

### 2. Road routing

| Option | Licence and commercial use | Cost | Fit |
|---|---|---|---|
| **Self-hosted OSRM** on an Egypt OpenStreetMap extract | BSD-2-Clause engine (Known). OSM data is ODbL: attribution is required, and share-alike applies to derived *databases* | Server RAM and CPU only. Assumption: an Egypt extract needs a few GB of RAM to pre-process | Fast matrix and route. Custom profiles are Lua files, so a TUKTUK profile can be written. Needs a new `RoadProvider` adapter (the interface exists at `apps/api/src/logistics/routing.ts:6-7`) |
| Self-hosted GraphHopper (open-source edition) | Apache-2.0 (Known). Same ODbL data terms | Server only | Closest to the adapter that already exists. Assumption: the hosted API and the self-hosted engine expose different endpoints, so the adapter will need changes |
| Self-hosted Valhalla | MIT (Known) | Server only | Good multi-modal costing; heavier to run |
| GraphHopper hosted API | Commercial plans; free tier terms must be checked | Paid at production volume (Assumption) | Adapter already built (`routing.ts:10-38`, `directions.ts`). Egypt profile coverage is **unverified** (docs/EXTERNAL_SERVICES_SETUP.md) |
| Google Maps or other commercial routing APIs | Commercial terms, billing account required | Paid | Not recommended under the cost constraint |

**Recommendation:** run OSRM or GraphHopper yourself on the same server, or a second small one, using a Geofabrik Egypt extract. Keep the provider behind the existing `RoadProvider` interface. Verify distances for each vehicle class on real streets in the launch region before turning on prices; that is a P0 acceptance item. Ship the OSM attribution in the apps and the portal.

### 3. Map display (basemap)

| Option | Licence and commercial use | Cost | Notes |
|---|---|---|---|
| **Self-hosted vector tiles** (a Protomaps PMTiles file of the region, served by Caddy) | Assumption: Protomaps tools are BSD-licensed. Data is ODbL with required attribution | Disk and bandwidth on our own server | No third-party request, no key. Works with MapLibre (portal) and with `flutter_map` through a vector-tile plugin (Assumption: plugin choice to evaluate) |
| OpenFreeMap public instance | Verified (web, 2026-12-05): no key, no registration and no stated request limits. **The ToS does not explicitly grant commercial use and gives no uptime guarantee**; disputes go to arbitration in Hungary | Free | Acceptable for staging. For production, prefer self-hosting the same open data |
| MapTiler Cloud free plan | Verified (web, 2026-12-05): **free plan is non-commercial / R&D only** | Paid plan needed for production | The candidate named in `EXTERNAL_SERVICES_SETUP.md` **cannot be used free in production** |
| `tile.openstreetmap.org` | Verified (web): OSMF tile usage policy forbids heavy use, such as an app distributed to the public, without permission | Free but not allowed | **Do not use** |

**Recommendation:** self-hosted vector tiles for the launch region. For turn-by-turn navigation, the Rider app can open the phone's own maps app with a deep link and the stop coordinates, at no API cost. That needs an owner privacy decision: the stop coordinates leave our system to the maps app.

### 4. Geocoding and addresses

Free-text Egyptian addresses geocode poorly with any provider (Assumption). **Recommendation:** the customer drops a pin on the map, and adds landmark text and a building/floor/apartment note. Do not depend on geocoding for the pilot. If search is needed later: Nominatim public is limited to about 1 request per second and forbids heavy use (Known policy; self-host under GPL-2.0), or Photon (Apache-2.0) self-hosted.

### 5. Phone verification (OTP)

| Option | Commercial use | Cost | Notes |
|---|---|---|---|
| Firebase / Google Identity Platform phone auth | Allowed | Verified (web, 2026-12-05): needs the paid Blaze plan; first 10 SMS per day free; one Google page shows **Egypt at about USD 0.16 per SMS** (conflicting figures exist, confirm in console) | Moves auth partly to Google, so it would need an architecture decision |
| An Egyptian SMS aggregator | Contract | Per message. Sender-ID registration required (Assumption) | Fits the existing challenge storage best; needs a small `SmsSender` adapter |
| WhatsApp Business Platform authentication templates | Meta business terms | Per message (Assumption) | Popular in Egypt; needs a verified business |
| **No OTP for the pilot**: staff-verified accounts | n/a | Free | Riders and shops are already created by staff with setup codes (`docs/ACCOUNTS.md`). Customers could be created by support after a phone call, or verified by the Rider at the first COD delivery. **Owner decision** |

**Recommendation:** add a provider-neutral `SmsSender` interface now, which is cheap and needs no account. For a closed pilot, use staff-verified onboarding with no SMS at all. Choose a paid SMS provider only before opening customer sign-up to the public. Before any real SMS goes out, add **SMS-pumping protection**: a daily global cap, per-prefix limits and limits shared across instances.

### 6. Push notifications

| Option | Licence and commercial use | Cost | Notes |
|---|---|---|---|
| **Firebase Cloud Messaging** | Google terms; commercial use allowed (Known) | Free to send (Known) | The only reliable background delivery on standard Android. Adds Google Play Services and a privacy-policy entry |
| ntfy / UnifiedPush self-hosted | Apache-2.0 / GPL-2.0 (Known) | Server only | Background delivery on stock Android depends on battery optimisation (Assumption). Good as a fallback, not as the main path |
| Foreground polling only | n/a | Free | Enough for a small pilot while the Rider keeps the app open and online. Needs a foreground service on Android |

**Recommendation:** for the pilot, foreground polling plus an Android foreground service while the Rider is online; it already polls. Add FCM in the phase after the pilot. Notification text must not contain addresses or amounts.

### 7. Error tracking, monitoring and logs

| Option | Licence and commercial use | Cost | Notes |
|---|---|---|---|
| **GlitchTip self-hosted** | MIT (Known). Accepts Sentry SDKs | Server only. Assumption: about 1 GB RAM plus PostgreSQL and Redis/Valkey | Use `@sentry/node` and `sentry_flutter` pointed at our own server. Scrub PII before sending |
| Sentry SaaS free developer plan | Commercial use allowed on the free plan (Assumption: confirm current terms) | Free, with a small event quota | Data leaves Egypt (see 9) |
| Sentry self-hosted | Functional Source Licence (Known): self-hosting for your own use is allowed | Assumption: needs a large server | Too heavy for this budget |
| Firebase Crashlytics (mobile only) | Google terms | Free | Mobile crashes only |
| **Uptime Kuma** | MIT (Known) | Server only. Should run on a **different** machine or network from production | HTTP checks on `/api/ready` with Telegram or email alerts |
| Logs: Docker `json-file` with rotation, or journald | n/a | Free | Enough for a pilot. Loki (AGPL-3.0, internal use fine) later |
| Metrics: node-exporter + Prometheus (Apache-2.0) + Grafana (AGPL-3.0) | Known | Server only | Optional after the pilot |

### 8. Backups

| Option | Licence | Cost | Notes |
|---|---|---|---|
| **`pg_dump` nightly + WAL archiving with pgBackRest or WAL-G** | MIT / Apache-2.0 (Known) | Storage only | WAL archiving gives point-in-time recovery. A nightly dump alone loses up to 24 hours |
| restic (BSD-2) to an off-site bucket | Known | Assumption: small S3-compatible free tiers exist (e.g. 10 GB) | Encrypts before upload. Keep the restic key offline with the owner |
| Self-hosted S3: MinIO | Verified (web, 2026-12-05): **community edition is in maintenance mode, no binaries since late 2025**. Avoid | | Use SeaweedFS (Apache-2.0) or Garage (AGPL-3.0) only if self-hosted object storage is truly needed |

**Recommendation:** pgBackRest (or WAL-G) with WAL archiving to an off-site bucket. Monthly restore drill into a separate database, plus `node apps/api/scripts/check-migrations.mjs` against the restored copy.

### 9. Egyptian data-protection law (owner and counsel)

Verified (web, 2026-12-05):
- The Executive Regulations of the Personal Data Protection Law No. 151 of 2020 were issued on **1 November 2025** (Ministerial Decree 816/2025, as cited by CMS and Al Tamimi).
- They require controller and processor licensing.
- They require a **separate licence or permit from the Personal Data Protection Center before transferring personal data outside Egypt** (Article 16, per those summaries).
- The statutory one-year compliance window ran to about **November 2026**. We did not verify whether it was extended.

Consequences for every choice above:
- Hosting outside Egypt, a foreign SMS, error-tracking or push provider, and opening the Rider's stop in a third-party maps app may all be cross-border transfers.
- **Before real customer data is collected, counsel must confirm:**
  - the licence Tayarak needs as controller;
  - whether to host in Egypt;
  - the transfer permits;
  - the privacy notice and consent texts;
  - the retention periods for GPS, chat, support conversations and order addresses.

  These are owner decisions 10 and 11 in [PRELAUNCH_ACCEPTANCE.md](../PRELAUNCH_ACCEPTANCE.md).

### 10. Google Play

Verified (web, 2026-12-05):
- **Personal** developer accounts created after 13 November 2023 must run a closed test with **at least 12 testers opted in continuously for 14 days** before applying for production access.
- Secondary sources say **organisation** accounts are exempt; confirm this on Google's page.

Plan for this time in the schedule.

Other points:
- Registration has a one-time fee (Assumption: about USD 25). That is an owner purchase.
- Apps that let users create an account must also let them **delete the account in the app and from a web link** (Google Play policy; Assumption: confirm current wording). Both exist: in the apps (account screen) and on the web at `/delete-account` (portal).
- The Rider app could be distributed outside Play (signed APK) for a closed pilot. Assumption: Google's planned developer-verification rules for sideloaded apps may apply by country; check before relying on it.

### 11. CI and supply chain (free)

GitHub Actions already runs and passed on `main`: the CI and Flutter runs for PR #90 on 3 December 2026 (`gh run list`). The free additions are:
- Dependabot
- CodeQL
- GitHub secret scanning or gitleaks (MIT)
- `pnpm audit`
- OSV-Scanner (Apache-2.0)

Assumption: availability on a private repository depends on the GitHub plan.

### 12. Things to avoid or replace

- `redis:7-alpine` in `docker-compose.yml` is unused by the code. Redis 7.4 and later changed licence (RSALv2/SSPL; Redis 8 added AGPL-3.0). If a shared cache is needed later, use **Valkey** (BSD-3) or keep the counters in PostgreSQL.
- MapTiler free, `tile.openstreetmap.org`, and the public Nominatim must **not** be used for production traffic.
- MinIO community edition: unmaintained.

## Sources (checked 5 December 2026)

- [MapTiler Cloud terms](https://www.maptiler.com/terms/cloud/), [MapTiler pricing](https://www.maptiler.com/cloud/pricing/)
- [OpenFreeMap](https://openfreemap.org), [OpenFreeMap terms](https://openfreemap.org/tos/)
- [OSMF tile usage policy](https://operations.osmfoundation.org/policies/tiles/)
- [Google Play: testing requirements for new personal accounts](https://support.google.com/googleplay/android-developer/answer/14151465)
- [CMS: Egypt PDPL executive regulations issued](https://cms.law/en/are/legal-updates/egypt-s-pdpl-executive-regulations-issued-one-year-compliance-countdown-begins), [Al Tamimi: from policy to practice](https://www.tamimi.com/law-update/general/articles/from-policy-to-practice-egypt-issues-executive-regulations-of-the-personal-data-protection-law/)
- [Firebase pricing](https://firebase.google.com/pricing), [Identity Platform pricing](https://cloud.google.com/identity-platform/pricing)
- [InfoQ: MinIO S3 API alternatives](https://www.infoq.com/news/2025/12/minio-s3-api-alternatives)
