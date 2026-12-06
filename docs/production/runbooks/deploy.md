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
   $compose logs migrate db-grants
   ```
4. Smoke checks:
   - `curl -fsS https://<api domain>/api/ready` returns `ready`;
   - staff sign-in with two-step works in the portal;
   - one read in each role works.
5. Watch for 30 minutes: `$compose logs -f api | grep -v '"status":2'`, error rate, latency.

Every migration must work with the previous application version (expand, migrate, contract), so that [rollback.md](rollback.md) stays possible.
