# Deploy an approved release

Only after the owner approves this specific release, and with CI green on `main`.

1. On the server, check out the approved commit and build its images, tagged with the commit:
   ```sh
   git fetch && git checkout <sha>
   export TAYARAK_VERSION=<sha>
   $compose build
   ```
   The portal's settings are built in. `MAP_PROVIDER=protomaps` must be in `deploy/.env.prod` before this step (Compose passes it on as `NEXT_PUBLIC_MAP_PROVIDER`); without it the portal builds without a map and says nothing.

   Then let the new version read its settings. It touches nothing that runs, and names every setting it would refuse at its start:
   ```sh
   $compose run --rm --no-deps -T -e DISPATCH_WORKER_ENABLED=true api node -e "require('./dist/config.js').loadConfig(); console.log('settings ok')"
   ```
2. **Backup first.** Take a base backup now and wait for `base_backup.done`:
   ```sh
   $compose exec -T -u postgres backup sh /deploy/backup/backup.sh now
   ```
3. Run the migrations while the old version keeps serving. `migrate` runs `check-migrations` first and **stops on any changed history**:
   ```sh
   $compose run --rm --no-deps migrate
   ```
   Go on only when it ends without `STOP` and without an error. Otherwise review it now: nothing has been replaced yet.
4. Start the new version:
   ```sh
   $compose up -d
   $compose restart backup
   $compose logs migrate db-grants
   $compose ps
   ```
   `up -d` takes the old containers away before it starts the new ones. If something stops it here, bring the previous version back with the command in [rollback.md](rollback.md), then review.

   `backup` reads `deploy/backup/backup.sh` only when it starts, and `up -d` does not start it again for a changed file. It misses no WAL: the slot keeps it. When the release changed `deploy/Caddyfile`, run `$compose restart caddy` too (a few seconds without HTTPS).

   When the release changed the road servers in `deploy/routing/compose.routing.yml`, replace them before `up -d`, while the old version still serves: `$compose up -d --no-deps --wait osrm-car osrm-bicycle`. Otherwise the API waits for them with everything else.

   `$compose ps` must show the new tag on `api`, `worker`, `retention` and `portal`. Then write `TAYARAK_VERSION=<sha>` in `deploy/.env.prod`, so that a later command, such as a password rotation, starts this release again.
5. Smoke checks:
   - `curl -fsS https://<api domain>/api/ready` returns `ready`;
   - staff sign-in with two-step works in the portal;
   - one read in each role works;
   - a cart in the customer app gets a delivery price (`POST /api/quotes` answers 201). A 503 means the routing file was left out or an OSRM server is not healthy;
   - the portal's `/health` page shows the new version, and a dispatch round less than a minute old.
6. Ask staff and shops to load the portal again and sign in: a page that was open during the release goes on with the old code until then.
7. Watch for 30 minutes: `$compose logs -f api worker | grep -v '"status":2'`, error rate, latency.

Every migration must work with the previous application version (expand, migrate, contract), so that [rollback.md](rollback.md) stays possible.
