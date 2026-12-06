-- Database roles for Tayarak. Run once per database by a PostgreSQL administrator, never by Prisma or the app:
--
--   psql -v ON_ERROR_STOP=1 -h <host> -U <admin> -d <database> -f deploy/db/roles.sql
--
-- Safe to run again. It sets no passwords: give the login roles theirs separately, from the secret store
-- (ALTER ROLE tayarak_app PASSWORD '…'), never in a file or in Git.
--
--   tayarak_owner      NOLOGIN. Owns the schema and every table, sequence and function in it.
--   tayarak_migrator   LOGIN. Member of tayarak_owner; each of its sessions switches to tayarak_owner.
--   tayarak_app        LOGIN. What the API uses. Not an owner: no DDL, no TRUNCATE, no trigger changes, and
--                      DELETE or UPDATE only where deploy/db/grants.sql allows them.
--   tayarak_retention  LOGIN. Reserved for scheduled purges (roadmap F8). Gets nothing here yet.
--
-- After this file, run migrations as the migrator, then deploy/db/grants.sql. Repeat grants.sql after every
-- migration.

\set ON_ERROR_STOP on

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'tayarak_owner') THEN CREATE ROLE tayarak_owner NOLOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'tayarak_migrator') THEN CREATE ROLE tayarak_migrator LOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'tayarak_app') THEN CREATE ROLE tayarak_app LOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'tayarak_retention') THEN CREATE ROLE tayarak_retention LOGIN; END IF;
END $$;

-- None of these may create roles or databases or bypass row security, whatever was granted before.
ALTER ROLE tayarak_owner NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE tayarak_migrator NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE tayarak_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
ALTER ROLE tayarak_retention NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
GRANT tayarak_owner TO tayarak_migrator;
-- Every migrator session acts as the owner, so tables created by migrations always belong to tayarak_owner.
ALTER ROLE tayarak_migrator SET role = 'tayarak_owner';

-- The database: only these roles may connect. The app and retention roles may not create schemas or temporary tables.
DO $$
BEGIN
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO tayarak_migrator, tayarak_app, tayarak_retention', current_database());
  EXECUTE format('GRANT CREATE, TEMPORARY ON DATABASE %I TO tayarak_owner', current_database());
END $$;

-- The schema belongs to the owner. Nobody else may create objects in it.
ALTER SCHEMA public OWNER TO tayarak_owner;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO tayarak_app, tayarak_retention;

-- Tables and sequences the owner creates later start with read, insert and update for the app: never delete.
ALTER DEFAULT PRIVILEGES FOR ROLE tayarak_owner IN SCHEMA public GRANT SELECT, INSERT, UPDATE ON TABLES TO tayarak_app;
ALTER DEFAULT PRIVILEGES FOR ROLE tayarak_owner IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO tayarak_app;
