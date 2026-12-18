import { type Kysely, sql } from 'kysely';
import { enableTenantIsolation } from '../rls.js';

const id = sql`gen_random_uuid()`;
const now = sql`now()`;

export async function up(db: Kysely<unknown>): Promise<void> {
  // The cash drawer of an outlet for one shift: opened with a float, closed with a count.
  await db.schema
    .createTable('cash_sessions')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(id))
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('outlet_id', 'uuid', (c) => c.notNull().references('outlets.id'))
    .addColumn('status', 'text', (c) => c.notNull().defaultTo('open'))
    .addColumn('opening_paise', 'integer', (c) => c.notNull())
    .addColumn('opened_by', 'uuid', (c) => c.notNull().references('users.id'))
    .addColumn('opened_at', 'timestamptz', (c) => c.notNull().defaultTo(now))
    // Worked out and stored at closing, so the record never changes afterwards.
    .addColumn('expected_paise', 'integer')
    .addColumn('counted_paise', 'integer')
    .addColumn('difference_paise', 'integer')
    .addColumn('close_note', 'text')
    .addColumn('closed_by', 'uuid', (c) => c.references('users.id'))
    .addColumn('closed_at', 'timestamptz')
    .addCheckConstraint(
      'cash_sessions_status_check',
      sql`status in ('open', 'closed')`,
    )
    .addCheckConstraint('cash_sessions_opening_check', sql`opening_paise >= 0`)
    .addCheckConstraint(
      'cash_sessions_closed_check',
      sql`(status = 'open' and closed_at is null) or (status = 'closed' and closed_at is not null and counted_paise is not null and expected_paise is not null)`,
    )
    .execute();
  // One drawer per outlet: a second session cannot be opened while one is open.
  await sql`create unique index cash_sessions_one_open_key on cash_sessions (outlet_id) where status = 'open'`.execute(
    db,
  );
  await db.schema
    .createIndex('cash_sessions_outlet_idx')
    .on('cash_sessions')
    .columns(['outlet_id', 'opened_at'])
    .execute();

  // Cash put into or taken out of the drawer that is not a sale: change float, petty expenses.
  await db.schema
    .createTable('cash_movements')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(id))
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('session_id', 'uuid', (c) =>
      c.notNull().references('cash_sessions.id').onDelete('cascade'),
    )
    .addColumn('type', 'text', (c) => c.notNull())
    .addColumn('amount_paise', 'integer', (c) => c.notNull())
    .addColumn('reason', 'text', (c) => c.notNull())
    .addColumn('created_by', 'uuid', (c) => c.notNull().references('users.id'))
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(now))
    .addCheckConstraint('cash_movements_type_check', sql`type in ('in', 'out')`)
    .addCheckConstraint('cash_movements_amount_check', sql`amount_paise > 0`)
    .execute();
  await db.schema
    .createIndex('cash_movements_session_idx')
    .on('cash_movements')
    .columns(['session_id', 'created_at'])
    .execute();

  // Money received against a bill. One row per part, so a bill can be paid in several ways.
  await db.schema
    .createTable('payments')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(id))
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('outlet_id', 'uuid', (c) => c.notNull().references('outlets.id'))
    .addColumn('bill_id', 'uuid', (c) => c.notNull().references('bills.id'))
    .addColumn('method', 'text', (c) => c.notNull())
    // What was applied to the bill.
    .addColumn('amount_paise', 'integer', (c) => c.notNull())
    // Cash only: what the guest handed over, and the change given back.
    .addColumn('tendered_paise', 'integer')
    .addColumn('change_paise', 'integer', (c) => c.notNull().defaultTo(0))
    // UPI transaction or card machine approval number. Never a card number.
    .addColumn('reference', 'text')
    .addColumn('card_last4', 'text')
    // Cash goes into the drawer that was open at the time.
    .addColumn('cash_session_id', 'uuid', (c) =>
      c.references('cash_sessions.id'),
    )
    // Sent by the till with each attempt: the same key never makes a second payment.
    .addColumn('idempotency_key', 'uuid', (c) => c.notNull())
    .addColumn('created_by', 'uuid', (c) => c.notNull().references('users.id'))
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(now))
    .addCheckConstraint(
      'payments_method_check',
      sql`method in ('cash', 'card', 'upi')`,
    )
    .addCheckConstraint('payments_amount_check', sql`amount_paise > 0`)
    .addCheckConstraint(
      'payments_cash_check',
      sql`(method = 'cash') = (cash_session_id is not null)`,
    )
    .addCheckConstraint(
      'payments_card_last4_check',
      sql`card_last4 is null or card_last4 ~ '^[0-9]{4}$'`,
    )
    .addUniqueConstraint('payments_idempotency_key', [
      'tenant_id',
      'idempotency_key',
    ])
    .execute();
  await sql`create unique index payments_outlet_reference_key on payments (outlet_id, method, lower(reference)) where reference is not null`.execute(
    db,
  );
  await db.schema
    .createIndex('payments_bill_idx')
    .on('payments')
    .columns(['bill_id', 'created_at'])
    .execute();
  await db.schema
    .createIndex('payments_session_idx')
    .on('payments')
    .columns(['cash_session_id'])
    .execute();

  // Two outlets of one business must never issue the same invoice number.
  await sql`create unique index bills_tenant_invoice_number_key on bills (tenant_id, invoice_number) where invoice_number is not null`.execute(
    db,
  );

  for (const table of ['cash_sessions', 'cash_movements', 'payments']) {
    await enableTenantIsolation(db, table);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists bills_tenant_invoice_number_key`.execute(db);
  for (const table of ['payments', 'cash_movements', 'cash_sessions']) {
    await db.schema.dropTable(table).execute();
  }
}
