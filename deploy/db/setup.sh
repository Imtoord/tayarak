#!/bin/sh
# One-shot database setup for deploy/compose.prod.yml, run in the PostgreSQL image.
#
#   roles   as the PostgreSQL administrator: deploy/db/roles.sql, then the login passwords from the environment.
#   grants  as tayarak_migrator, after migrations: deploy/db/grants.sql.
#
# Both steps are safe to repeat. Passwords are read inside psql with \getenv, so they never appear in a command line,
# a file or the log.
set -eu
step=${1:?usage: setup.sh roles|grants}
export PGHOST=postgres PGDATABASE="$POSTGRES_DB" PGCONNECT_TIMEOUT=10

case "$step" in
  roles)
    export PGUSER="$POSTGRES_USER" PGPASSWORD="$POSTGRES_PASSWORD"
    psql -X -q -v ON_ERROR_STOP=1 -f /deploy/db/roles.sql
    psql -X -q -v ON_ERROR_STOP=1 <<'SQL'
-- A failing statement is logged with its text; keep these out of the server log even then.
SET log_min_error_statement = panic;
SET log_statement = 'none';
\getenv migrator_password MIGRATOR_DB_PASSWORD
\getenv app_password APP_DB_PASSWORD
\getenv backup_password BACKUP_DB_PASSWORD
\getenv retention_password RETENTION_DB_PASSWORD
ALTER ROLE tayarak_migrator PASSWORD :'migrator_password';
ALTER ROLE tayarak_app PASSWORD :'app_password';
-- The backup service (deploy/backup/backup.sh): physical replication, plus a connection to this database whose only
-- right is INSERT into "BackupRun" (its results, for the staff page; deploy/db/grants.sql). It reads nothing.
SELECT 'CREATE ROLE tayarak_backup' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'tayarak_backup') \gexec
ALTER ROLE tayarak_backup LOGIN REPLICATION NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT PASSWORD :'backup_password';
SELECT format('GRANT CONNECT ON DATABASE %I TO tayarak_backup', current_database()) \gexec
-- Scheduled purges (roadmap F8): its rights are in grants.sql.
ALTER ROLE tayarak_retention PASSWORD :'retention_password';
SQL
    echo "database roles ready"
    ;;
  grants)
    export PGUSER=tayarak_migrator PGPASSWORD="$MIGRATOR_DB_PASSWORD"
    psql -X -q -v ON_ERROR_STOP=1 -f /deploy/db/grants.sql
    echo "table rights for tayarak_app applied"
    ;;
  *) echo "unknown step: $step" >&2; exit 2 ;;
esac
