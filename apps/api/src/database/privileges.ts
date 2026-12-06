import { PrismaClient } from '@prisma/client';

/**
 * What is wrong with the database login the API is using, for a deployment: it must be tayarak_app (or a role like
 * it), never a superuser, the owner of the tables, or a role that can create objects. An owner can drop triggers,
 * truncate the ledger and rewrite the audit log, so a bug or a stolen password would be able to erase evidence.
 * See deploy/db/roles.sql and grants.sql.
 */
export async function databasePrivilegeProblems(db: Pick<PrismaClient, '$queryRawUnsafe'>): Promise<string[]> {
  const [row] = await db.$queryRawUnsafe<{ superuser: boolean; owned: number; create: boolean; truncate: number }[]>(`
    SELECT r.rolsuper AS superuser,
      (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = current_schema() AND c.relkind IN ('r', 'p') AND pg_has_role(current_user, c.relowner, 'USAGE')) AS owned,
      has_schema_privilege(current_user, current_schema(), 'CREATE') AS "create",
      (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = current_schema() AND c.relkind IN ('r', 'p') AND has_table_privilege(current_user, c.oid, 'TRUNCATE')) AS truncate
    FROM pg_roles r WHERE r.rolname = current_user`);
  const problems: string[] = [];
  if (!row) return ['the database login could not be identified'];
  if (row.superuser) problems.push('the database login is a superuser');
  if (row.owned > 0) problems.push(`the database login owns ${row.owned} table(s), or is a member of their owner`);
  if (row.create) problems.push('the database login may create objects in the schema');
  if (row.truncate > 0) problems.push(`the database login may truncate ${row.truncate} table(s)`);
  return problems;
}
