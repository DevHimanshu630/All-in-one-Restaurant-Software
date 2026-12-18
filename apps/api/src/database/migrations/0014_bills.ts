import { type Kysely, sql } from 'kysely';
import { enableTenantIsolation } from '../rls.js';

const id = sql`gen_random_uuid()`;
const now = sql`now()`;
const money = (name: string) => [name, 'integer'] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  // A bill: first a draft that can be changed, then an invoice that cannot.
  let bills = db.schema
    .createTable('bills')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(id))
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('outlet_id', 'uuid', (c) => c.notNull().references('outlets.id'))
    .addColumn('status', 'text', (c) => c.notNull().defaultTo('draft'))
    .addColumn('order_type', 'text', (c) => c.notNull())
    .addColumn('table_label', 'text')
    .addColumn('customer_name', 'text')
    .addColumn('customer_phone', 'text')
    .addColumn('customer_gstin', 'text')
    .addColumn('notes', 'text')
    // The discount on the whole bill. Value: basis points for percent, paise for amount.
    .addColumn('discount_type', 'text')
    .addColumn('discount_value', 'integer')
    .addColumn('discount_reason', 'text')
    .addColumn('discount_by', 'uuid', (c) => c.references('users.id'))
    // The service charge rate used on this bill, and whether it was taken off.
    .addColumn('service_charge_bps', 'integer', (c) => c.notNull().defaultTo(0))
    .addColumn('service_charge_removed', 'boolean', (c) =>
      c.notNull().defaultTo(false),
    )
    .addColumn('service_charge_removed_reason', 'text')
    // How this bill was worked out. Fixed once it becomes an invoice.
    .addColumn('prices_include_tax', 'boolean', (c) =>
      c.notNull().defaultTo(false),
    )
    .addColumn('charge_tax', 'boolean', (c) => c.notNull().defaultTo(false))
    .addColumn('round_to_rupee', 'boolean', (c) =>
      c.notNull().defaultTo(false),
    );
  for (const [name, type] of [
    money('gross_paise'),
    money('item_discount_paise'),
    money('bill_discount_paise'),
    money('service_charge_paise'),
    money('taxable_paise'),
    money('cgst_paise'),
    money('sgst_paise'),
    money('round_off_paise'),
    money('total_paise'),
    money('paid_paise'),
    money('refunded_paise'),
  ]) {
    bills = bills.addColumn(name, type, (c) => c.notNull().defaultTo(0));
  }
  await bills
    // Set when the bill becomes an invoice.
    .addColumn('invoice_number', 'text')
    .addColumn('invoice_fy', 'text')
    .addColumn('invoice_seq', 'integer')
    .addColumn('document_type', 'text')
    // The seller's details as printed, so a later change of address or GSTIN
    // never changes an old invoice.
    .addColumn('seller', 'jsonb')
    .addColumn('business_date', 'date')
    .addColumn('finalised_at', 'timestamptz')
    .addColumn('finalised_by', 'uuid', (c) => c.references('users.id'))
    .addColumn('cancelled_at', 'timestamptz')
    .addColumn('cancelled_by', 'uuid', (c) => c.references('users.id'))
    .addColumn('cancel_reason', 'text')
    .addColumn('created_by', 'uuid', (c) => c.notNull().references('users.id'))
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(now))
    .addColumn('updated_at', 'timestamptz', (c) => c.notNull().defaultTo(now))
    .addCheckConstraint(
      'bills_status_check',
      sql`status in ('draft', 'finalised', 'partially_paid', 'paid', 'cancelled')`,
    )
    .addCheckConstraint(
      'bills_order_type_check',
      sql`order_type in ('dine_in', 'takeaway', 'delivery')`,
    )
    .addCheckConstraint(
      'bills_discount_check',
      sql`(discount_type is null and discount_value is null) or (discount_type in ('percent', 'amount') and discount_value > 0)`,
    )
    .addCheckConstraint(
      'bills_document_type_check',
      sql`document_type is null or document_type in ('tax_invoice', 'bill_of_supply', 'bill')`,
    )
    // A draft has no number; anything else that was issued has one.
    .addCheckConstraint(
      'bills_invoice_check',
      sql`(invoice_number is null) = (finalised_at is null)`,
    )
    .execute();
  await sql`create unique index bills_outlet_invoice_number_key on bills (outlet_id, invoice_number) where invoice_number is not null`.execute(
    db,
  );
  await db.schema
    .createIndex('bills_outlet_status_idx')
    .on('bills')
    .columns(['outlet_id', 'status', 'created_at'])
    .execute();

  let lines = db.schema
    .createTable('bill_lines')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(id))
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('bill_id', 'uuid', (c) =>
      c.notNull().references('bills.id').onDelete('cascade'),
    )
    .addColumn('item_id', 'uuid', (c) =>
      c.notNull().references('menu_items.id'),
    )
    .addColumn('variant_id', 'uuid', (c) =>
      c.references('menu_item_variants.id').onDelete('set null'),
    )
    // Copies taken when the line is added: the menu can change later, the bill must not.
    .addColumn('name', 'text', (c) => c.notNull())
    .addColumn('variant_name', 'text')
    .addColumn('code', 'text')
    .addColumn('food_type', 'text', (c) => c.notNull())
    .addColumn('hsn_code', 'text')
    .addColumn('tax_rate_bps', 'integer', (c) => c.notNull())
    .addColumn('tax_name', 'text', (c) => c.notNull())
    // The add-ons chosen, with their names and prices at the time.
    .addColumn('modifiers', 'jsonb', (c) =>
      c.notNull().defaultTo(sql`'[]'::jsonb`),
    )
    // Identifies "the same thing ordered again", so quantities add up.
    .addColumn('merge_key', 'text', (c) => c.notNull())
    // One unit, add-ons included.
    .addColumn('unit_price_paise', 'integer', (c) => c.notNull())
    .addColumn('quantity', 'integer', (c) => c.notNull())
    .addColumn('discount_type', 'text')
    .addColumn('discount_value', 'integer')
    .addColumn('discount_reason', 'text')
    .addColumn('discount_by', 'uuid', (c) => c.references('users.id'))
    .addColumn('status', 'text', (c) => c.notNull().defaultTo('active'))
    .addColumn('void_reason', 'text')
    .addColumn('voided_by', 'uuid', (c) => c.references('users.id'))
    .addColumn('voided_at', 'timestamptz')
    // Set when the line goes to the kitchen; from then on it can only be voided.
    .addColumn('kot_sent_at', 'timestamptz')
    .addColumn('position', 'integer', (c) => c.notNull().defaultTo(0));
  for (const [name, type] of [
    money('gross_paise'),
    money('item_discount_paise'),
    money('bill_discount_paise'),
    money('service_charge_paise'),
    money('taxable_paise'),
    money('cgst_paise'),
    money('sgst_paise'),
    money('total_paise'),
  ]) {
    lines = lines.addColumn(name, type, (c) => c.notNull().defaultTo(0));
  }
  await lines
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(now))
    .addColumn('updated_at', 'timestamptz', (c) => c.notNull().defaultTo(now))
    .addCheckConstraint('bill_lines_quantity_check', sql`quantity >= 1`)
    .addCheckConstraint('bill_lines_price_check', sql`unit_price_paise >= 0`)
    .addCheckConstraint(
      'bill_lines_status_check',
      sql`status in ('active', 'void')`,
    )
    .addCheckConstraint(
      'bill_lines_discount_check',
      sql`(discount_type is null and discount_value is null) or (discount_type in ('percent', 'amount') and discount_value > 0)`,
    )
    .execute();
  await db.schema
    .createIndex('bill_lines_bill_idx')
    .on('bill_lines')
    .columns(['bill_id', 'position'])
    .execute();

  // The last invoice number given out, per outlet and financial year. The row
  // is locked while a number is taken, so two cashiers never get the same one.
  await db.schema
    .createTable('invoice_sequences')
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('outlet_id', 'uuid', (c) =>
      c.notNull().references('outlets.id').onDelete('cascade'),
    )
    .addColumn('fy', 'text', (c) => c.notNull())
    .addColumn('last_seq', 'integer', (c) => c.notNull().defaultTo(0))
    .addPrimaryKeyConstraint('invoice_sequences_pkey', ['outlet_id', 'fy'])
    .execute();

  for (const table of ['bills', 'bill_lines']) {
    await sql`
      create trigger ${sql.raw(table)}_set_updated_at before update on ${sql.table(table)}
      for each row execute function app.set_updated_at()
    `.execute(db);
  }
  for (const table of ['bills', 'bill_lines', 'invoice_sequences']) {
    await enableTenantIsolation(db, table);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of ['invoice_sequences', 'bill_lines', 'bills']) {
    await db.schema.dropTable(table).execute();
  }
}
