#!/bin/sh
# Restore drill: rebuild the database from the newest base backup plus every streamed WAL file, in a throw-away
# container that cannot reach the live database, then report what came back and how long it took.
#
#   docker compose -f deploy/compose.prod.yml --env-file deploy/.env.prod --profile drill run --rm restore-drill
#
# /backups is mounted read-only. Nothing is written outside this container, which is removed afterwards.
# DRILL_EXPECT_SQL (optional): a query that must return `t` on the restored copy, or the drill fails.
set -eu

if [ "$(id -u)" = 0 ]; then
  # The result is left in /drill-reports for the backup service to record ("BackupRun", the staff /backups page).
  if [ -d /drill-reports ]; then chown postgres:postgres /drill-reports; chmod 700 /drill-reports; fi
  exec gosu postgres sh "$0" "$@"
fi

# report OK [DETAIL]: one status file; deploy/backup/backup.sh checks each field and inserts it. No path, no data.
report() {
  [ -d /drill-reports ] && [ -w /drill-reports ] || return 0
  file="/drill-reports/$(date -u +%s)-$$-drill.status"
  printf 'kind=RESTORE_DRILL\nok=%s\nat=%s\nname=%s\nbytes=\nseconds=%s\ndetail=%s\n' "$1" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${base_name:-}" "$(( $(date -u +%s) - ${started:-$(date -u +%s)} ))" "${2:-}" > "$file.tmp"
  mv "$file.tmp" "$file"
}
finished=false
trap 'if [ "$finished" != true ]; then report false; fi' EXIT

export PGUSER="${POSTGRES_USER:?POSTGRES_USER names the restored cluster's administrator}"
started=$(date -u +%s)
base=$(ls -1d /backups/base/*Z 2>/dev/null | sort | tail -n 1 || true)
[ -n "$base" ] || { echo "restore drill: no base backup in /backups/base" >&2; exit 1; }
base_name=$(basename "$base")
work=/tmp/restore; data=$work/data; wal=$work/wal
rm -rf "$work"; mkdir -p "$data" "$wal"; chmod 700 "$data"

tar -xzf "$base/base.tar.gz" -C "$data"
tar -xzf "$base/pg_wal.tar.gz" -C "$data/pg_wal"
# The WAL file still being written is named .partial; recovery needs it under its real name to reach the latest change.
for file in /backups/wal/*; do
  [ -f "$file" ] || continue
  name=$(basename "$file"); cp "$file" "$wal/${name%.partial}"
done

touch "$data/recovery.signal"
cat >> "$data/postgresql.auto.conf" <<EOF
restore_command = 'cp $wal/%f %p'
recovery_target_action = 'promote'
EOF
# Sockets only: the restored copy accepts no network connections.
pg_ctl -D "$data" -w -t 3600 -l "$work/server.log" -o "-c listen_addresses='' -c hba_file=$data/pg_hba.conf" start > /dev/null
until [ "$(psql -X -At -d postgres -c 'SELECT NOT pg_is_in_recovery()' 2>/dev/null)" = t ]; do sleep 1; done
restored=$(date -u +%s)

db=${POSTGRES_DB:-tayarak}
q() { psql -X -At -d "$db" -c "$1"; }
migrations=$(q "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL")
counts=""
for table in User Order VendorOrder AuditLog; do
  counts="$counts,\"$table\":$(q "SELECT count(*) FROM \"$table\"")"
done
printf '{"event":"restore_drill.done","base":"%s","seconds":%s,"migrations":%s%s}\n' \
  "$(basename "$base")" "$(( restored - started ))" "$migrations" "$counts"
detail="{\"migrations\":$migrations,\"counts\":{${counts#,}}"

if [ -n "${DRILL_EXPECT_SQL:-}" ]; then
  [ "$(q "$DRILL_EXPECT_SQL")" = t ] || { echo "restore drill: expectation failed" >&2; pg_ctl -D "$data" -m fast stop > /dev/null; exit 1; }
  echo '{"event":"restore_drill.expectation_met"}'
  detail="${detail},\"expectationMet\":true"
fi
pg_ctl -D "$data" -m fast stop > /dev/null
finished=true
report true "${detail}}"
