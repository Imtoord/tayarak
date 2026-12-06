# Restore and the monthly drill

**What exists:**
- `backup` streams every WAL change into the `backups` volume as it happens, through the replication slot `tayarak_backup`.
- It takes a base backup every `BACKUP_INTERVAL_HOURS` (default 24) and keeps the newest `BACKUP_KEEP` (default 7), with the WAL from the oldest of them onwards.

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

Record each run's date, `seconds` and counts. Compare the counts with the live database:

```sh
$compose exec -T postgres psql -U tayarak_admin -d tayarak -Atc 'SELECT count(*) FROM "Order"'
```

The live count may be slightly higher, because of orders written after the drill started.

CI makes a change **after** the base backup, then checks that the restored copy has it (`DRILL_EXPECT_SQL`). This proves that WAL replay, not only the base backup, works.

## Real restore (after data loss)

1. Stop writers: `$compose stop api worker`. Keep `backup` running unless the disk is failing.
2. Copy the `backups` volume somewhere safe before touching anything.
3. Run the drill steps by hand into a **new** volume. To stop before a bad change, add `recovery_target_time = '<UTC time>'` to `postgresql.auto.conf` before starting.
4. Check the copy:
   - `check-migrations` says OK;
   - the counts look right;
   - the portal works against it read-only.
5. Point `postgres` at the new volume, then start `api`.
6. Write down what was lost: the time between the last WAL received and the failure.
