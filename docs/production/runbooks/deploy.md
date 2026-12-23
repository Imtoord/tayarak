# Deploy an approved release

Only after the owner approves this specific release, and with CI green on `main`.

1. On the server, check out the approved commit and build its images, tagged with the commit:
   ```sh
   git fetch && git checkout <sha>
   export TAYARAK_VERSION=<sha>
   $compose build
   ```
2. **Backup first.** Take a base backup now and wait for `base_backup.done`:
   ```sh
   $compose exec -T -u postgres backup sh /deploy/backup/backup.sh now
   ```
3. Start the new version. `migrate` runs `check-migrations` first and **stops on any changed history**. If it prints `STOP`, do not continue: keep the old version running and review.
   ```sh
   $compose up -d
   $compose restart backup
   $compose logs migrate db-grants
   $compose ps
   ```
   `backup` reads `deploy/backup/backup.sh` only when it starts, and `up -d` does not start it again for a changed file. It misses no WAL: the slot keeps it. When the release changed `deploy/Caddyfile`, run `$compose restart caddy` too (a few seconds without HTTPS).

   `$compose ps` must show the new tag on `api`, `worker`, `retention` and `portal`. Then write `TAYARAK_VERSION=<sha>` in `deploy/.env.prod`, so that a later command, such as a password rotation, starts this release again.
4. Smoke checks:
   - `curl -fsS https://<api domain>/api/ready` returns `ready`;
   - staff sign-in with two-step works in the portal;
   - one read in each role works;
   - a cart in the customer app gets a delivery price (`POST /api/quotes` answers 201). A 503 means the routing file was left out or an OSRM server is not healthy;
   - the portal's `/health` page shows the new version, and a dispatch round less than a minute old.
5. Watch for 30 minutes: `$compose logs -f api worker | grep -v '"status":2'`, error rate, latency.

Every migration must work with the previous application version (expand, migrate, contract), so that [rollback.md](rollback.md) stays possible.
