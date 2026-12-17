import { type Kysely, sql } from 'kysely';
import { enableTenantIsolation } from '../rls.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  // Settings every outlet starts from. An outlet stores only what it changes.
  await db.schema
    .alterTable('tenants')
    .addColumn('outlet_defaults', 'jsonb', (c) =>
      c.notNull().defaultTo(sql`'{}'::jsonb`),
    )
    .execute();

  await db.schema
    .alterTable('outlets')
    .addColumn('timezone', 'text', (c) => c.notNull().defaultTo('Asia/Kolkata'))
    .addColumn('currency', 'text', (c) => c.notNull().defaultTo('INR'))
    // Local time at which a new business day starts. A restaurant open past
    // midnight sets this later, so late bills count for the day before.
    .addColumn('business_day_start', 'text', (c) =>
      c.notNull().defaultTo('00:00'),
    )
    // Weekly opening hours. Empty until the owner sets them.
    .addColumn('opening_hours', 'jsonb')
    // Only the settings this outlet changed from the restaurant's defaults.
    .addColumn('settings', 'jsonb', (c) =>
      c.notNull().defaultTo(sql`'{}'::jsonb`),
    )
    .execute();
  await sql`
    alter table outlets add constraint outlets_business_day_start_check
    check (business_day_start ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
  `.execute(db);

  // A date on which an outlet keeps different hours, or is closed.
  await db.schema
    .createTable('outlet_special_days')
    .addColumn('id', 'uuid', (c) =>
      c.primaryKey().defaultTo(sql`gen_random_uuid()`),
    )
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('outlet_id', 'uuid', (c) =>
      c.notNull().references('outlets.id').onDelete('cascade'),
    )
    .addColumn('date', 'date', (c) => c.notNull())
    // The hours kept on this date. An empty list means closed all day.
    .addColumn('slots', 'jsonb', (c) => c.notNull().defaultTo(sql`'[]'::jsonb`))
    .addColumn('note', 'text')
    .addColumn('created_at', 'timestamptz', (c) =>
      c.notNull().defaultTo(sql`now()`),
    )
    .addColumn('updated_at', 'timestamptz', (c) =>
      c.notNull().defaultTo(sql`now()`),
    )
    .addUniqueConstraint('outlet_special_days_outlet_date_key', [
      'outlet_id',
      'date',
    ])
    .execute();
  await sql`
    create trigger outlet_special_days_set_updated_at before update on outlet_special_days
    for each row execute function app.set_updated_at()
  `.execute(db);
  await enableTenantIsolation(db, 'outlet_special_days');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('outlet_special_days').execute();
  await db.schema
    .alterTable('outlets')
    .dropColumn('timezone')
    .dropColumn('currency')
    .dropColumn('business_day_start')
    .dropColumn('opening_hours')
    .dropColumn('settings')
    .execute();
  await db.schema.alterTable('tenants').dropColumn('outlet_defaults').execute();
}
