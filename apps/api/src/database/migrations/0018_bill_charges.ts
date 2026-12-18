import type { Kysely } from 'kysely';

/** A fixed charge on a bill: packaging for takeaway, delivery for delivery. */
export async function up(db: Kysely<unknown>): Promise<void> {
  let table = db.schema.alterTable('bills').addColumn('charge_label', 'text');
  for (const name of [
    'charge_paise',
    'charge_tax_bps',
    'charge_taxable_paise',
    'charge_cgst_paise',
    'charge_sgst_paise',
  ]) {
    table = table.addColumn(name, 'integer', (c) => c.notNull().defaultTo(0));
  }
  await table.execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  let table = db.schema.alterTable('bills').dropColumn('charge_label');
  for (const name of [
    'charge_paise',
    'charge_tax_bps',
    'charge_taxable_paise',
    'charge_cgst_paise',
    'charge_sgst_paise',
  ]) {
    table = table.dropColumn(name);
  }
  await table.execute();
}
