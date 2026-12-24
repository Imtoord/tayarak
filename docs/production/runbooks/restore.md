# Restore and the monthly drill

**What exists:**
- `backup` streams every WAL change into the `backups` volume as it happens, through the replication slot `tayarak_backup`.
- It takes a base backup every `BACKUP_INTERVAL_HOURS` (default 24) and keeps the newest `BACKUP_KEEP` (default 7), with the WAL from the oldest of them onwards.

- Each base backup (and each failure) and each restore drill is recorded in the `"BackupRun"` table, which administrators see on the portal page **النسخ الاحتياطي** (`/backups`, F13.14): time, size, duration, success, whether an off-site copy exists, and the drill's migrations and row counts. No path is recorded.
  - `backup.sh` writes a small status file (`/backups/status/*.status`), then inserts it as `tayarak_backup`, whose only right in the database is `INSERT` on `"BackupRun"` (`deploy/db/grants.sql`; `setup.sh roles` gives it `CONNECT`). A file stays until the insert works, retried every 10 minutes, so a database that is down or not yet migrated loses nothing; each failed try logs `status.unrecorded`.
  - The drill has no network: it leaves its result in the `drill-reports` volume, and the backup service records it within a minute. A malformed file is renamed `*.rejected` and logged `status.rejected`.
  - A base backup is "late" on the page two hours after `BACKUP_INTERVAL_HOURS` (26 hours by default). After a failed one, the service tries again every half hour. `offsite` is false on every row until the off-site copy below exists.

- **A gap in the WAL.** If the backup is stopped, or its volume is full, while the database writes more than 4 GB of WAL (`max_slot_wal_keep_size`), PostgreSQL drops what the slot still needed. The service notices within a minute of running (`wal.gap` in `$compose logs backup`), records a failed run for the page, makes a new slot and takes a base backup at once.
  - The WAL from before the gap moves to `/backups/wal-until-<UTC time>`. It is deleted once every kept base backup is newer.
  - To restore to a moment before the gap, use a base backup from before it, with that folder instead of `/backups/wal`. A moment inside the gap cannot be restored.

**Limit:** these copies are on the same host as the database. Losing the disk or the server loses them too, until an encrypted off-site copy is set up. That needs the owner's storage account (DEPLOYMENT_PLAN.md, "Backups and recovery").

## Monthly drill (also run in CI)

```sh
$compose --profile drill run --rm restore-drill
```

The drill:
1. Extracts the newest base backup into a container with **no network**.
2. Replays every streamed WAL file, including the one still being written.
3. Promotes the copy and prints one line: the base used, `seconds` to a usable database, applied migrations, and row counts for `User`, `Order`, `VendorOrder` and `AuditLog`.
4. Removes the container.

The result (success or failure, `seconds`, migrations and counts) appears on `/backups` within a minute; there is nothing to write down by hand. Compare the counts with the live database:

```sh
$compose exec -T postgres psql -U tayarak_admin -d tayarak -Atc 'SELECT count(*) FROM "Order"'
```

The live count may be slightly higher, because of orders written after the drill started.

CI makes a change **after** the base backup, then checks that the restored copy has it (`DRILL_EXPECT_SQL`). This proves that WAL replay, not only the base backup, works.

## Real restore (after data loss)

1. Stop writers: `$compose stop api worker retention`. Keep `backup` running unless the disk is failing.
2. Copy the `backups` volume somewhere safe before touching anything.
3. Run the drill steps by hand into a **new** volume. To stop before a bad change, add `recovery_target_time = '<UTC time>'` to `postgresql.auto.conf` before starting.
4. Check the copy:
   - `check-migrations` says OK;
   - the counts look right;
   - the portal works against it read-only.
5. Point `postgres` at the new volume, then `$compose up -d`: the API, the worker and the daily purge start again. The backup finds no slot in this database, so it makes one and takes a base backup at once.
6. Write down what was lost: the time between the last WAL received and the failure.
