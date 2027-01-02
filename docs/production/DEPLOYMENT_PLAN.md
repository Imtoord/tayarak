# Deployment plan (proposal — nothing is deployed)

Phase F0, 5 December 2026. This is a design, not an approval. **No server, domain, account or subscription has been bought or created.** Each item marked *owner* needs the owner's explicit decision. Every deployment, and every merge that leads to one, needs approval for that specific change.

## Current state (CONFIRMED)

| Item | State | Evidence |
|---|---|---|
| Dockerfiles, `.dockerignore` | `apps/api/Dockerfile` (targets `runtime` and `migrate`), `apps/admin/Dockerfile` (Next standalone), root `.dockerignore`. Built, started and scanned by `.github/workflows/images.yml`; nothing is pushed or deployed | F7a |
| Compose stack and proxy | `deploy/compose.prod.yml`, `deploy/Caddyfile`, `deploy/db/setup.sh`, `deploy/.env.prod.example`. Written to be rehearsed by `.github/workflows/images.yml` with HTTPS from Caddy's local CA, but that workflow has never run (GitHub billing) and Docker is not installed on the development PC, so **the stack has never been started anywhere**; nothing is deployed | F7b |
| `docker-compose.yml` | Local development only: PostgreSQL 16 and Redis 7 on 127.0.0.1; Redis unused | `docker-compose.yml`, grep of `apps/api/src` |
| API process | `node dist/main.js`, binds `API_HOST` (default 127.0.0.1) and `API_PORT` (3001) | `apps/api/package.json`, `main.ts:20-21` |
| Portal process | `next start --hostname 127.0.0.1 --port 3000`; no `output: 'standalone'` | `apps/admin/package.json:7-8`, `next.config.mjs` |
| Health | `/api/health` (liveness) and `/api/ready` (database plus migrated table, 503 without details) | `health.controller.ts:9-22` |
| Graceful shutdown | `enableShutdownHooks()`, Prisma disconnect, dispatch timer cleared | `main.ts:12`, `prisma.service.ts:7`, `dispatch.ts:45` |
| Migrations | `prisma migrate deploy` only, forward-only, plus a read-only drift checker | `docs/DATABASE.md`, `apps/api/scripts/check-migrations.mjs` |
| Background work | Dispatch tick (`setInterval`, 5 s) inside the API process when `DISPATCH_WORKER_ENABLED=true`. GPS and quote retention also run in that tick | `dispatch.ts:39-45,298-299` |
| Files on disk | None. Product pictures are in PostgreSQL, or in the R2 bucket with `MEDIA_STORAGE=r2` (MEDIA.md) | `commerce/images.ts`, `media/media.ts` |
| CI | GitHub Actions: API build, lint and tests against PostgreSQL 18; Flutter format, analyze, test, **web** build. No Android build, no deploy job | `.github/workflows/*.yml` |
| Backups | `backup` service: continuous WAL streaming (`pg_receivewal`, replication slot, synchronous flush) plus a daily base backup, 7 kept, on the same host. Restore drill in CI proves WAL replay. **No off-site copy yet** (owner's storage account) | F7c, `runbooks/restore.md` |
| Monitoring, alerts | None | — |
| CI security checks | `security.yml`: gitleaks on new commits (blocking, redacted); `pnpm audit --prod` at high (blocking); full `pnpm audit` and OSV-Scanner over pnpm and Dart lock files (reported, not blocking yet); weekly re-run. Trivy on images (`images.yml`). Dependabot update PRs, grouped. Every action pinned to a commit SHA. **No CodeQL:** a private repository needs paid GitHub Advanced Security | F7d |

## Target topology for the pilot (lowest cost)

This assumes one VPS chosen by the owner. The minimum size is an assumption: 2 vCPU, 4 GB RAM, 40+ GB SSD, Ubuntu LTS. Place the server according to the data-protection decision in [EXTERNAL_SERVICES.md §9](EXTERNAL_SERVICES.md#9-egyptian-data-protection-law-owner-and-counsel).

```
            Internet (443 only)
                   │
             ┌─────▼─────┐   automatic Let's Encrypt TLS, HSTS, security headers,
             │   Caddy   │   per-IP rate limit, overwrites X-Forwarded-For
             └──┬─────┬──┘
   api.<domain> │     │ portal.<domain>
          ┌─────▼──┐ ┌▼────────┐
          │  api   │ │ portal  │  Next standalone; rewrites /api → api:3001
          │ (x1)   │ └─────────┘
          └──┬─────┘
             │      ┌──────────────┐
             │      │ worker (x1)  │  same API image, DISPATCH_WORKER_ENABLED=true,
             │      └──────┬───────┘  no public port
          ┌──▼─────────────▼──┐
          │ PostgreSQL 18     │  private network only; app role ≠ owner role
          └──┬────────────────┘
             │ WAL archive + nightly base backup (pgBackRest or WAL-G)
             ▼
     off-site encrypted bucket (owner account)

  Optional on the same host:  routing engine (OSRM/GraphHopper OSS, Egypt extract),
                              vector tiles (PMTiles file served by Caddy),
                              GlitchTip (error tracking)
  On a different host/network: Uptime Kuma → alerts to the owner's phone
```

Why one host:
- The measured load is modest: 25 simultaneous users had a median under 150 ms on a developer PC (`docs/LOAD_AND_ACCESSIBILITY.md`).
- A pilot in one region does not need high availability.
- The weak points of a single host are hardware failure and the time to restore it. They are covered by off-site backups and a written, rehearsed restore, with a target restore time agreed with the owner.

Keep `api` at **one replica** until the dispatch leader lock (SEC-19) is done. The shared rate limits (SEC-06) are done in F5c.

## Artifacts to add (roadmap phase F7)

1. **`apps/api/Dockerfile`**, multi-stage.
   - Uses `corepack pnpm install --frozen-lockfile`, `prisma generate`, then `nest build`.
   - Runtime image is `node:22-bookworm-slim` with a non-root user.
   - Prisma `binaryTargets` must include the image's platform (SEC-25 / infra P2).
   - Command `node dist/main.js`, health check on `/api/ready`.
   - No `.env` is copied into the image.
2. **`apps/admin/Dockerfile`**: `output: 'standalone'`, a configurable `HOSTNAME`/`PORT`, non-root user, and `TAYARAK_API_ORIGIN` set at **build** time, because `next.config.mjs` reads it then.
3. **`.dockerignore`**: `node_modules`, `.env*`, `.local`, `.git`, `docs/captures`, Flutter build outputs.
4. **`deploy/compose.prod.yml`**:
   - Services: `caddy`, `api`, `worker`, `portal`, `postgres`, `backup`.
   - Configuration comes from a root-only `deploy/.env.prod` that is never committed. A committed `deploy/.env.prod.example` lists the names only.
5. **`deploy/Caddyfile`**:
   - Two sites.
   - HSTS, plus CSP for the portal.
   - Request body limit.
   - `header -Server`.
   - Rate limit on `/api/auth/*`.
   - Only the proxy talks to the containers.
6. **`deploy/db/roles.sql`**, run once by a database administrator:
   - Owner role (NOLOGIN), migration role, application role.
   - Grants: no TRUNCATE, DDL or DELETE on evidence and ledger tables for the application role.
   - A retention role.
   - A CI test that applies it to a scratch database and proves the denials (SEC-01).
7. **Runbooks** in [`docs/production/runbooks/`](runbooks/README.md): deploy, roll back, restore, rotate a secret, revoke all sessions, disable a region, incident checklist (F7c).

## Running the stack (F7b)

`deploy/compose.prod.yml` starts, in order, each step waiting for the one before:

1. `postgres` (PostgreSQL 18, internal network only, no published port).
2. `db-roles`: `roles.sql` as the administrator, then the `tayarak_migrator` and `tayarak_app` passwords from the env file. psql reads them with `\getenv`, so they are never on a command line, and the session turns statement logging off.
3. `migrate`: `check-migrations` (stops on a changed history), then `prisma migrate deploy` as `tayarak_migrator`.
4. `db-grants`: `grants.sql` as `tayarak_migrator`.
5. `api` as `tayarak_app`, `NODE_ENV=production`, `TRUST_PROXY=1`. Production refuses to start with any other kind of login.
6. `portal`, then `caddy`: the only service that publishes ports (80, 443). `/api/*` on both sites goes straight to the API; HTTP redirects to HTTPS.

The application containers are read-only, drop all Linux capabilities and cannot gain new privileges. Docker rotates the logs (5 × 10 MB per container). The dispatch `worker` is behind the `worker` profile and does not start until phase F3 is accepted. A server that takes orders runs it together with the routing file: `$compose` in [runbooks/README.md](runbooks/README.md) names both, for every command. Starting the stack again is safe: roles, migrations and grants run again and change nothing.

Local rehearsal (any machine with Docker; CI does exactly this in `.github/workflows/images.yml`):

```sh
cp deploy/.env.prod.example deploy/.env.prod     # set TLS_MODE=internal, *.example.test names, random hex passwords
chmod 600 deploy/.env.prod
docker compose -f deploy/compose.prod.yml --env-file deploy/.env.prod up -d --build
docker compose -f deploy/compose.prod.yml --env-file deploy/.env.prod cp caddy:/data/caddy/pki/authorities/local/root.crt ca.crt
curl --cacert ca.crt --resolve api.example.test:443:127.0.0.1 https://api.example.test/api/ready
```

Not in the official Caddy image, so not configured: per-address request limits at the proxy. The API's own sign-in limits apply, and count the real caller address. Adding a rate-limit plugin means building Caddy with third-party code; that needs a review first.

## Environment configuration (production)

The API must refuse to start if any line below is wrong (SEC-04 startup validation, roadmap F1).

| Variable | Production value |
|---|---|
| `NODE_ENV` | `production` |
| `DATABASE_URL` | Application role, private host, `sslmode` as the host requires, `connection_limit` set; the database name must **not** end in `_test` |
| `MIGRATION_DATABASE_URL` | Migration role. Used only by the deploy step; not given to the running API |
| `API_HOST` / `API_PORT` | `0.0.0.0` inside the container network only / `3001` |
| `TRUST_PROXY` (new) | The proxy's exact address or hop count |
| `CLIENT_ORIGINS` | `https://portal.<domain>`. Assumption: the Android apps send no `Origin` header, so they are not affected by CORS |
| `IDENTITY_MFA_KEY` | 64 hex characters, from the secret store; rotation procedure documented |
| `IDENTITY_STAFF_MFA_REQUIRED` | `false` (owner, 31 December 2026: staff use the password alone); `true` brings the authenticator code back |
| `ROUTES_PROVIDER` and routing settings | The chosen engine, after verifying each vehicle profile |
| `LOGISTICS_DISPATCH_ENABLED` | `true` only after phase F3 acceptance |
| `DISPATCH_WORKER_ENABLED` | `true` on the **worker** service only |
| `SUPPORT_DESK_ENABLED` | Only after the owner decides how long conversations are kept |
| Every `*SANDBOX*`, `PHASE2_TEST_CHECKOUT`, `ALLOW_SYNTHETIC_*`, `FINANCE_SANDBOX_*`, `IDENTITY_SANDBOX_SMS_ENABLED`, `CHAT_SANDBOX_ENABLED` | **Absent.** Startup fails if any is `true` |
| `TAYARAK_API_ORIGIN` (portal, build time) | `https://api.<domain>` |
| Flutter `API_BASE_URL` (dart-define) | `https://api.<domain>/api/`. The release build fails without it (SEC-12) |
| Flutter `SIMULATED_POSITION` | Never set |

Secrets:
- Keep secrets in the root-only env file on the server, or in SOPS + age-encrypted files with the key held by the owner.
- Never put them in Git, chat, CI logs or a Docker image layer.
- CI needs no production secret: it does not deploy.

## Release procedure (after approval of each release)

1. Merge the approved PR. CI must be green on `main`.
2. Build images on the server, or in CI pushed to a private registry; the owner decides. Tag them with the commit SHA.
3. **Backup:** trigger a base backup and confirm it finished.
4. Run `node apps/api/scripts/check-migrations.mjs` against production, read-only. If it says **STOP**, stop.
5. Apply migrations as the **migration role**: `prisma migrate deploy`.
6. Start the new `api`, `worker`, `retention` and `portal` containers, and restart `backup` ([deploy.md](runbooks/deploy.md)).
7. Smoke checks: `/api/ready` returns 200; staff sign-in works; one read in each role works. For COD flows, use a test account in a test region; there is no synthetic data in production.
8. Watch errors and latency for 30 minutes.

**Rolling back:**
- Application: start the previous image tag, without the one-shot steps: the previous `migrate` refuses the newer history ([rollback.md](runbooks/rollback.md)).
- Database: migrations are forward-only and there are no down migrations (`docs/DATABASE.md:51`). A bad migration is undone by restoring the pre-deploy backup into a **new** database and switching the connection, after review.
- So every migration in a release must be compatible with the previous application version (expand → migrate → contract).

## Backups and recovery

Targets proposed for the owner to approve:
- **RPO** (data loss) ≤ 15 minutes, using WAL archiving.
- **RTO** (time to restore) ≤ 4 hours.

| Item | Plan |
|---|---|
| Method | pgBackRest or WAL-G: weekly full, daily differential, continuous WAL archiving, to an off-site, encrypted, versioned bucket in a separate owner account |
| Retention | 30 days of point-in-time recovery, plus monthly copies for 12 months. Settlement and audit records may need longer: counsel and accountant decide |
| Drill | Monthly: restore into a scratch database; run `check-migrations`; count rows in key tables; open the portal against it read-only. Record the result and the time taken |
| Secrets backup | Encryption keys and `IDENTITY_MFA_KEY` kept offline by the owner. If the MFA key is lost, every staff member must enrol two-step sign-in again |
| What is not backed up | Riders' latest positions (deliberately short-lived) |

## Monitoring and alerting (minimum)

| Signal | Tool | Alert |
|---|---|---|
| `/api/ready` and the portal home page | Uptime Kuma on another host | 2 failures in a row |
| API 5xx rate and unhandled errors | GlitchTip (self-hosted) or Sentry free | Any new error type; a 5xx rate above 1% for 5 minutes |
| Mobile crashes | `sentry_flutter` → GlitchTip, or Crashlytics | New crash |
| Disk, memory, CPU | node-exporter + a small Prometheus/Grafana, or the provider's panel | Disk > 80% |
| Backup freshness | A cron job that checks the age of the last WAL and base backup | Older than 1 h / 26 h |
| Dispatch health | Count of orders waiting for a Rider longer than 10 minutes (already handed to staff, `docs/COMPLETE_JOURNEY.md`) | > 0 in business hours |
| Certificate expiry | Uptime Kuma | < 14 days |

Logs:
- JSON to stdout, collected by Docker with rotation (`max-size`, `max-file`).
- Redact phone numbers, coordinates, tokens and `Authorization` headers (SEC-08).
- Keep logs 14–30 days, subject to the owner and counsel.

## Environments

| Environment | Purpose | Data |
|---|---|---|
| Local | Development, `corepack pnpm demo` | Synthetic, `_test` databases |
| CI | Build and test | Throw-away PostgreSQL |
| **Staging** (new) | Same images and Compose file as production, on the same or a second small VPS, with its own database and its own domain | Synthetic only. Sandbox flags still **off**. Staging tests production code paths, not the sandbox |
| Production | The pilot | Real, minimal personal data |

## Android delivery

1. Final application IDs (*owner*), for example `app.tayarak.customer` and `app.tayarak.rider`. They cannot change after the first Play upload.
2. Upload key generated and held by the owner. CI gets it only for signed release builds, through encrypted secrets. Enrol in Play App Signing.
3. CI builds `flutter build appbundle --release` with `--dart-define=API_BASE_URL=…`. The build fails without the define.
4. Distribution:
   - Rider app to known Riders, through Play internal or closed testing or a signed APK (*owner*).
   - Customer app through Play closed testing first: 12 testers for 14 days for a new personal account (see EXTERNAL_SERVICES §10), then production after approval.
5. Before submission:
   - Privacy policy URL.
   - Data-safety form.
   - Account deletion in the app and on the web.
   - Location permission declaration and prominent disclosure (Rider app).
   - Content rating.

## What this plan deliberately does not include

- Payment providers or real money transfers.
- iOS: the customer app has an `ios/` folder and builds unsigned; it is not signed, tried on a phone or published.
- More than one region.
- Autoscaling or Kubernetes.
- Paid CDNs.
