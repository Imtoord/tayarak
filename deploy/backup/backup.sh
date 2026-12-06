#!/bin/sh
# Continuous backup for deploy/compose.prod.yml, in the PostgreSQL image.
#
#   WAL:   pg_receivewal streams every change into /backups/wal through the replication slot `tayarak_backup`, so
#          the server keeps WAL the backup has not received yet (capped by max_slot_wal_keep_size).
#   Base:  pg_basebackup into /backups/base/<UTC time>/ (tar, gzip, with its own WAL) every BACKUP_INTERVAL_HOURS.
#   Keep:  the newest BACKUP_KEEP base backups, and the WAL from the oldest of them onwards.
#
# Restoring: deploy/backup/restore-drill.sh and docs/production/runbooks/restore.md. These copies are on the same
# host; an encrypted off-site copy needs the owner's storage account (docs/production/DEPLOYMENT_PLAN.md).
set -eu

if [ "$(id -u)" = 0 ]; then
  mkdir -p /backups/wal /backups/base
  chown -R postgres:postgres /backups
  chmod 700 /backups
  exec gosu postgres sh "$0" "$@"
fi

export PGHOST=postgres PGUSER=tayarak_backup PGPASSWORD="$BACKUP_DB_PASSWORD" PGCONNECT_TIMEOUT=10
interval_seconds=$(( ${BACKUP_INTERVAL_HOURS:-24} * 3600 ))
keep=${BACKUP_KEEP:-7}
log() { printf '{"time":"%s","service":"backup","event":"%s"%s}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" "${2:-}"; }

base_backup() {
  started=$(date -u +%s); name=$(date -u +%Y%m%dT%H%M%SZ); target="/backups/base/$name"
  if pg_basebackup -D "$target.partial" -Ft -z -X stream --checkpoint=fast --no-password --label="tayarak $name"; then
    # The first WAL file this backup needs: everything older can go once this is the oldest backup kept.
    tar -xzOf "$target.partial/base.tar.gz" backup_label | sed -n 's/^START WAL LOCATION: .*(file \(.*\))$/\1/p' > "$target.partial/START_WAL"
    mv "$target.partial" "$target"
    log base_backup.done ",\"name\":\"$name\",\"seconds\":$(( $(date -u +%s) - started )),\"bytes\":$(du -sb "$target" | cut -f1)"
  else
    rm -rf "$target.partial"; log base_backup.failed; return 1
  fi
  # Keep the newest $keep, then drop WAL older than the oldest kept backup.
  ls -1d /backups/base/*Z 2>/dev/null | sort | head -n -"$keep" | while read -r old; do rm -rf "$old"; log base_backup.removed ",\"name\":\"$(basename "$old")\""; done
  oldest=$(ls -1d /backups/base/*Z | sort | head -n 1)
  [ -s "$oldest/START_WAL" ] && pg_archivecleanup /backups/wal "$(cat "$oldest/START_WAL")"
  return 0
}

# One base backup now, for example just before a release (docs/production/runbooks/deploy.md):
#   docker compose ... exec -T -u postgres backup sh /deploy/backup/backup.sh now
if [ "${1:-}" = now ]; then base_backup; exit; fi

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
  sleep 60 & wait $!
done
log wal_receiver.stopped; exit 1
