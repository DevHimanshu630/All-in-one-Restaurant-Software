import { type Kysely, sql } from 'kysely';
import { enableTenantIsolation } from '../rls.js';

const id = sql`gen_random_uuid()`;
const now = sql`now()`;

export async function up(db: Kysely<unknown>): Promise<void> {
  // Money given back on a paid bill. The bill and its payments are never edited.
  await db.schema
    .createTable('refunds')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(id))
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('outlet_id', 'uuid', (c) => c.notNull().references('outlets.id'))
    .addColumn('bill_id', 'uuid', (c) => c.notNull().references('bills.id'))
    // How the money goes back: the same way some of it came in.
    .addColumn('method', 'text', (c) => c.notNull())
    .addColumn('amount_paise', 'integer', (c) => c.notNull())
    .addColumn('reason', 'text', (c) => c.notNull())
    // The items the refund is for, when it was made by choosing items.
    .addColumn('items', 'jsonb', (c) => c.notNull().defaultTo(sql`'[]'::jsonb`))
    // Cash comes out of the drawer that is open at the time.
    .addColumn('cash_session_id', 'uuid', (c) =>
      c.references('cash_sessions.id'),
    )
    .addColumn('idempotency_key', 'uuid', (c) => c.notNull())
    .addColumn('created_by', 'uuid', (c) => c.notNull().references('users.id'))
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(now))
    .addCheckConstraint(
      'refunds_method_check',
      sql`method in ('cash', 'card', 'upi')`,
    )
    .addCheckConstraint('refunds_amount_check', sql`amount_paise > 0`)
    .addCheckConstraint(
      'refunds_cash_check',
      sql`(method = 'cash') = (cash_session_id is not null)`,
    )
    .addUniqueConstraint('refunds_idempotency_key', [
      'tenant_id',
      'idempotency_key',
    ])
    .execute();
  await db.schema
    .createIndex('refunds_bill_idx')
    .on('refunds')
    .columns(['bill_id', 'created_at'])
    .execute();
  await db.schema
    .createIndex('refunds_session_idx')
    .on('refunds')
    .columns(['cash_session_id'])
    .execute();

  // Every time a bill is printed: the first is the original, the rest are duplicates.
  await db.schema
    .createTable('bill_prints')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(id))
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('bill_id', 'uuid', (c) =>
      c.notNull().references('bills.id').onDelete('cascade'),
    )
    .addColumn('duplicate', 'boolean', (c) => c.notNull())
    .addColumn('printed_by', 'uuid', (c) => c.notNull().references('users.id'))
    .addColumn('printed_at', 'timestamptz', (c) => c.notNull().defaultTo(now))
    .execute();
  await db.schema
    .createIndex('bill_prints_bill_idx')
    .on('bill_prints')
    .columns(['bill_id', 'printed_at'])
    .execute();

  // The printers of an outlet. Printing goes through the browser, so a printer
  // here is what to print on (paper width) and what for, not a network address.
  await db.schema
    .createTable('printers')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(id))
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('outlet_id', 'uuid', (c) =>
      c.notNull().references('outlets.id').onDelete('cascade'),
    )
    .addColumn('name', 'text', (c) => c.notNull())
    .addColumn('purpose', 'text', (c) => c.notNull())
    .addColumn('paper_width', 'text', (c) => c.notNull())
    .addColumn('is_default', 'boolean', (c) => c.notNull().defaultTo(false))
    .addColumn('status', 'text', (c) => c.notNull().defaultTo('active'))
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(now))
    .addColumn('updated_at', 'timestamptz', (c) => c.notNull().defaultTo(now))
    .addCheckConstraint(
      'printers_purpose_check',
      sql`purpose in ('receipt', 'kitchen')`,
    )
    .addCheckConstraint(
      'printers_paper_check',
      sql`paper_width in ('58mm', '80mm', 'a4')`,
    )
    .addCheckConstraint(
      'printers_status_check',
      sql`status in ('active', 'inactive')`,
    )
    // A printer that is switched off cannot be the default.
    .addCheckConstraint(
      'printers_default_check',
      sql`not (is_default and status = 'inactive')`,
    )
    .execute();
  await sql`create unique index printers_outlet_name_key on printers (outlet_id, lower(name))`.execute(
    db,
  );
  await sql`create unique index printers_one_default_key on printers (outlet_id, purpose) where is_default`.execute(
    db,
  );
  await sql`
    create trigger printers_set_updated_at before update on printers
    for each row execute function app.set_updated_at()
  `.execute(db);

  for (const table of ['refunds', 'bill_prints', 'printers']) {
    await enableTenantIsolation(db, table);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of ['printers', 'bill_prints', 'refunds']) {
    await db.schema.dropTable(table).execute();
  }
}
