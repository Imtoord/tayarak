#!/bin/sh
# Continuous backup for deploy/compose.prod.yml, in the PostgreSQL image.
#
#   WAL:   pg_receivewal streams every change into /backups/wal through the replication slot `tayarak_backup`, so
#          the server keeps WAL the backup has not received yet (capped by max_slot_wal_keep_size).
#   Base:  pg_basebackup into /backups/base/<UTC time>/ (tar, gzip, with its own WAL) every BACKUP_INTERVAL_HOURS.
#   Keep:  the newest BACKUP_KEEP base backups, and the WAL from the oldest of them onwards.
#
#   Status: each base backup, and each restore drill (deploy/backup/restore-drill.sh leaves its result in /drill-reports),
#          is written to a small spool file, then inserted into the "BackupRun" table for the staff page
#          (/backups, docs/production/runbooks/restore.md). tayarak_backup may only INSERT into that one table
#          (deploy/db/grants.sql). A spool file stays until the insert succeeds, so a database that is down or not yet
#          migrated loses nothing. Only times, sizes, durations and the backup's time-stamp name are sent: never a path.
#
# Restoring: deploy/backup/restore-drill.sh and docs/production/runbooks/restore.md. These copies are on the same
# host; an encrypted off-site copy needs the owner's storage account (docs/production/DEPLOYMENT_PLAN.md). Until then
# every row says offsite = false.
set -eu

if [ "$(id -u)" = 0 ]; then
  mkdir -p /backups/wal /backups/base /backups/status /drill-reports
  chown -R postgres:postgres /backups /drill-reports
  chmod 700 /backups /drill-reports
  exec gosu postgres sh "$0" "$@"
fi

export PGHOST=postgres PGUSER=tayarak_backup PGPASSWORD="$BACKUP_DB_PASSWORD" PGCONNECT_TIMEOUT=10
interval_seconds=$(( ${BACKUP_INTERVAL_HOURS:-24} * 3600 ))
keep=${BACKUP_KEEP:-7}
log() { printf '{"time":"%s","service":"backup","event":"%s"%s}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" "${2:-}"; }

# spool KIND OK [NAME BYTES SECONDS]: one status file for the "BackupRun" table.
spool() {
  mkdir -p /backups/status
  file="/backups/status/$(date -u +%s)-$$-$1.status"
  printf 'kind=%s\nok=%s\nat=%s\nname=%s\nbytes=%s\nseconds=%s\ndetail=\n' "$1" "$2" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${3:-}" "${4:-}" "${5:-}" > "$file.tmp"
  mv "$file.tmp" "$file"
}
# One value of a status file, only if it has the expected shape; anything else becomes empty (NULL).
field() { sed -n "s/^$2=\($3\)\$/\1/p" "$1" | head -n 1; }
# Insert every waiting status file, retrying at most every 10 minutes while the database refuses. A drill report comes
# from another container: each field is checked here, and the detail must parse as a JSON object of at most 2000 bytes
# (the table refuses anything else).
last_failure=0
flush() {
  set -- /backups/status/*.status /drill-reports/*.status
  pending=0; for f in "$@"; do [ -f "$f" ] && pending=$((pending + 1)); done
  [ "$pending" -gt 0 ] || return 0
  [ $(( $(date -u +%s) - last_failure )) -ge 600 ] || return 0
  for f in "$@"; do
    [ -f "$f" ] || continue
    kind=$(field "$f" kind 'BASE_BACKUP\|RESTORE_DRILL'); ok=$(field "$f" ok 'true\|false')
    at=$(field "$f" at '[0-9]\{4\}-[0-9]\{2\}-[0-9]\{2\}T[0-9]\{2\}:[0-9]\{2\}:[0-9]\{2\}Z')
    # A file without these three can never be inserted: set it aside instead of retrying it for ever.
    if [ -z "$kind" ] || [ -z "$ok" ] || [ -z "$at" ]; then mv "$f" "$f.rejected"; log status.rejected; continue; fi
    if PGDATABASE="${BACKUP_STATUS_DATABASE:-tayarak}" psql -X -q -v ON_ERROR_STOP=1 -v kind="$kind" -v ok="$ok" -v at="$at" \
      -v name="$(field "$f" name '[0-9]\{8\}T[0-9]\{6\}Z')" -v bytes="$(field "$f" bytes '[0-9]\{1,15\}')" \
      -v seconds="$(field "$f" seconds '[0-9]\{1,9\}')" -v detail="$(field "$f" detail '{.\{0,1998\}}')" <<'SQL' > /dev/null 2>&1
INSERT INTO "BackupRun" (kind, ok, at, name, bytes, seconds, detail)
VALUES (:'kind', :'ok'::boolean, :'at'::timestamptz, NULLIF(:'name', ''), NULLIF(:'bytes', '')::bigint, NULLIF(:'seconds', '')::int, NULLIF(:'detail', '')::jsonb)
ON CONFLICT DO NOTHING;
SQL
    then rm -f "$f"
    else last_failure=$(date -u +%s); log status.unrecorded ",\"pending\":$pending"; return 0
    fi
  done
}

base_backup() {
  started=$(date -u +%s); name=$(date -u +%Y%m%dT%H%M%SZ); target="/backups/base/$name"
  if pg_basebackup -D "$target.partial" -Ft -z -X stream --checkpoint=fast --no-password --label="tayarak $name"; then
    # The first WAL file this backup needs: everything older can go once this is the oldest backup kept.
    tar -xzOf "$target.partial/base.tar.gz" backup_label | sed -n 's/^START WAL LOCATION: .*(file \(.*\))$/\1/p' > "$target.partial/START_WAL"
    mv "$target.partial" "$target"
    seconds=$(( $(date -u +%s) - started )); bytes=$(du -sb "$target" | cut -f1)
    log base_backup.done ",\"name\":\"$name\",\"seconds\":$seconds,\"bytes\":$bytes"
    spool BASE_BACKUP true "$name" "$bytes" "$seconds"
  else
    rm -rf "$target.partial"; log base_backup.failed; spool BASE_BACKUP false "$name" "" "$(( $(date -u +%s) - started ))"; return 1
  fi
  # Keep the newest $keep, then drop WAL older than the oldest kept backup.
  ls -1d /backups/base/*Z 2>/dev/null | sort | head -n -"$keep" | while read -r old; do rm -rf "$old"; log base_backup.removed ",\"name\":\"$(basename "$old")\""; done
  oldest=$(ls -1d /backups/base/*Z | sort | head -n 1)
  [ -s "$oldest/START_WAL" ] && pg_archivecleanup /backups/wal "$(cat "$oldest/START_WAL")"
  return 0
}

# One base backup now, for example just before a release (docs/production/runbooks/deploy.md):
#   docker compose ... exec -T -u postgres backup sh /deploy/backup/backup.sh now
if [ "${1:-}" = now ]; then status=0; base_backup || status=$?; flush; exit "$status"; fi

until pg_isready -q; do sleep 2; done
pg_receivewal --slot=tayarak_backup --create-slot --if-not-exists --no-password
# Streams until stopped, flushing each change as it arrives; reconnects by itself after a server restart.
pg_receivewal -D /backups/wal --slot=tayarak_backup --synchronous --no-password &
receiver=$!
trap 'kill "$receiver" 2>/dev/null; exit 0' TERM INT

while kill -0 "$receiver" 2>/dev/null; do
  newest=$(ls -1d /backups/base/*Z 2>/dev/null | sort | tail -n 1 || true)
  age=$interval_seconds
  [ -n "$newest" ] && age=$(( $(date -u +%s) - $(stat -c %Y "$newest") ))
  if [ "$age" -ge "$interval_seconds" ]; then base_backup || true; fi
  flush
  sleep 60 & wait $!
done
log wal_receiver.stopped; exit 1
