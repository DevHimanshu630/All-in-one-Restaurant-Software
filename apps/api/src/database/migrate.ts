// Database migration command. Usage (from apps/api):
//   pnpm db:migrate            run every pending migration
//   pnpm db:rollback           undo the last migration
//   pnpm db:status             list migrations and whether they ran
//   pnpm db:create <name>      create a new empty migration file
import '../config/load-env.js';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { Kysely, PostgresDialect, sql } from 'kysely';
import {
  FileMigrationProvider,
  type MigrationResultSet,
  Migrator,
} from 'kysely/migration';
import pg from 'pg';

const migrationFolder = path.join(import.meta.dirname, 'migrations');

function requireUrl(name: string): URL {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set. Check the .env file.`);
  }
  return new URL(value);
}

/**
 * Creates or updates the two roles the API connects with, taking the names
 * and passwords from the connection URLs so there is one source of truth.
 *  - app role: no special rights, so row-level security always applies.
 *  - platform role: may bypass row-level security; used only by platform
 *    (super admin) code paths.
 */
async function ensureRoles(db: Kysely<unknown>): Promise<void> {
  const owner = requireUrl('DATABASE_MIGRATION_URL');
  const roles = [
    { url: requireUrl('DATABASE_URL'), attrs: 'nosuperuser nobypassrls' },
    {
      url: requireUrl('DATABASE_PLATFORM_URL'),
      attrs: 'nosuperuser bypassrls',
    },
  ];
  const database = owner.pathname.slice(1);

  for (const { url, attrs } of roles) {
    const name = decodeURIComponent(url.username);
    const password = decodeURIComponent(url.password);
    if (name === decodeURIComponent(owner.username)) {
      throw new Error(
        `The API must not connect as the migration user "${name}": it owns the tables and would bypass tenant isolation.`,
      );
    }
    const exists = await sql<{ n: number }>`
      select 1 as n from pg_roles where rolname = ${name}
    `.execute(db);
    const verb = exists.rows.length > 0 ? 'alter' : 'create';
    await sql`${sql.raw(verb)} role ${sql.id(name)} with login ${sql.raw(attrs)} password ${sql.lit(password)}`.execute(
      db,
    );
    await sql`grant connect on database ${sql.id(database)} to ${sql.id(name)}`.execute(
      db,
    );
    await sql`grant usage on schema public to ${sql.id(name)}`.execute(db);
    // Tables created by later migrations get the same rights automatically.
    await sql`alter default privileges in schema public grant select, insert, update, delete on tables to ${sql.id(name)}`.execute(
      db,
    );
    await sql`alter default privileges in schema public grant usage, select on sequences to ${sql.id(name)}`.execute(
      db,
    );
  }
}

/** The API roles have no business reading the migration bookkeeping tables. */
async function lockMigrationTables(db: Kysely<unknown>): Promise<void> {
  for (const name of ['DATABASE_URL', 'DATABASE_PLATFORM_URL']) {
    const role = decodeURIComponent(requireUrl(name).username);
    await sql`revoke all on kysely_migration, kysely_migration_lock from ${sql.id(role)}`.execute(
      db,
    );
  }
}

/**
 * The audit log can only grow. The API accounts may add and read entries,
 * never change or remove one, so even a bug or a stolen API account cannot
 * rewrite history. (Erasing a whole restaurant still removes its entries,
 * through the database's own cascade.)
 */
async function protectAuditLog(db: Kysely<unknown>): Promise<void> {
  const exists = await sql<{ n: number }>`
    select 1 as n from pg_class where relname = 'audit_logs' and relkind = 'r'
  `.execute(db);
  if (exists.rows.length === 0) return;
  for (const name of ['DATABASE_URL', 'DATABASE_PLATFORM_URL']) {
    const role = decodeURIComponent(requireUrl(name).username);
    await sql`revoke update, delete, truncate on audit_logs from ${sql.id(role)}`.execute(
      db,
    );
  }
}

/**
 * The platform administrator tables are not for the restaurant account. It
 * gets nothing on them, except reading announcements (to show a restaurant
 * its own). Nobody may change the platform audit log.
 */
async function protectPlatformTables(db: Kysely<unknown>): Promise<void> {
  const exists = async (table: string) =>
    (
      await sql<{ n: number }>`
        select 1 as n from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relname = ${table} and c.relkind = 'r'
      `.execute(db)
    ).rows.length > 0;
  const app = decodeURIComponent(requireUrl('DATABASE_URL').username);
  const platform = decodeURIComponent(
    requireUrl('DATABASE_PLATFORM_URL').username,
  );
  for (const table of [
    'platform_users',
    'platform_sessions',
    'platform_auth_tokens',
    'platform_audit_logs',
    'platform_settings',
    'platform_templates',
    'integration_events',
    'job_status',
  ]) {
    if (await exists(table))
      await sql`revoke all on ${sql.table(table)} from ${sql.id(app)}`.execute(
        db,
      );
  }
  for (const table of [
    'announcements',
    'announcement_tenants',
    'tenant_usage_daily',
  ]) {
    if (await exists(table))
      await sql`revoke insert, update, delete, truncate on ${sql.table(table)} from ${sql.id(app)}`.execute(
        db,
      );
  }
  if (await exists('platform_audit_logs'))
    await sql`revoke update, delete, truncate on platform_audit_logs from ${sql.id(platform)}`.execute(
      db,
    );
  // Subscriptions: the restaurant account reads its own plan, invoices and
  // payments, and changes none of them. A restaurant must not be able to
  // make itself "paid" through any bug in restaurant code.
  for (const table of [
    'subscription_plans',
    'plan_prices',
    'plan_entitlements',
    'subscriptions',
    'subscription_events',
    'subscription_invoices',
    'subscription_payments',
    'subscription_reminders',
  ]) {
    if (await exists(table))
      await sql`revoke insert, update, delete, truncate on ${sql.table(table)} from ${sql.id(app)}`.execute(
        db,
      );
  }
  for (const table of [
    'subscription_invoice_sequences',
    'payment_webhook_events',
  ]) {
    if (await exists(table))
      await sql`revoke all on ${sql.table(table)} from ${sql.id(app)}`.execute(
        db,
      );
  }
  // The record of calls to outside services, and the alerts about them, are
  // written by the integration services only. The restaurant account reads.
  for (const table of ['integration_messages', 'integration_alerts']) {
    if (await exists(table))
      await sql`revoke insert, update, delete, truncate on ${sql.table(table)} from ${sql.id(app)}`.execute(
        db,
      );
  }
  // What happened and what was charged can only be added to.
  for (const table of ['subscription_events']) {
    if (await exists(table))
      await sql`revoke update, delete, truncate on ${sql.table(table)} from ${sql.id(platform)}`.execute(
        db,
      );
  }
}

function report(action: string, { error, results }: MigrationResultSet): void {
  for (const result of results ?? []) {
    const mark = result.status === 'Success' ? 'ok  ' : 'FAIL';
    console.log(`${mark} ${action} ${result.migrationName}`);
  }
  if (results?.length === 0) console.log(`Nothing to ${action}.`);
  if (error) throw error;
}

async function createMigration(name: string | undefined): Promise<void> {
  if (!name || !/^[a-z0-9_]+$/.test(name)) {
    throw new Error(
      'Give the migration a name in snake_case, for example: pnpm db:create add_outlets',
    );
  }
  const files = (await fs.readdir(migrationFolder)).filter((f) =>
    /^\d{4}_/.test(f),
  );
  const next = String(files.length + 1).padStart(4, '0');
  const file = path.join(migrationFolder, `${next}_${name}.ts`);
  await fs.writeFile(
    file,
    `import { type Kysely } from 'kysely';

// Tenant tables: add a tenant_id column and call enableTenantIsolation(db, '<table>').
export async function up(db: Kysely<unknown>): Promise<void> {}

export async function down(db: Kysely<unknown>): Promise<void> {}
`,
  );
  console.log(`Created ${path.relative(process.cwd(), file)}`);
}

async function main(): Promise<void> {
  const [command, arg] = process.argv.slice(2);
  if (command === 'create') return createMigration(arg);

  const db = new Kysely<unknown>({
    dialect: new PostgresDialect({
      pool: new pg.Pool({
        connectionString: requireUrl('DATABASE_MIGRATION_URL').toString(),
        max: 1,
      }),
    }),
  });
  const migrator = new Migrator({
    db,
    provider: new FileMigrationProvider({ fs, path, migrationFolder }),
  });

  try {
    if (command === 'up') {
      await ensureRoles(db);
      report('migrate', await migrator.migrateToLatest());
      await lockMigrationTables(db);
      await protectAuditLog(db);
      await protectPlatformTables(db);
    } else if (command === 'down') {
      report('roll back', await migrator.migrateDown());
    } else if (command === 'status') {
      for (const m of await migrator.getMigrations()) {
        console.log(`${m.executedAt ? 'done   ' : 'pending'} ${m.name}`);
      }
    } else {
      throw new Error(
        'Unknown command. Use: up | down | status | create <name>',
      );
    }
  } finally {
    await db.destroy();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
