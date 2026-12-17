import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  // How far a new owner got in the setup wizard, so it can continue where
  // they left off. Step 0 is "not started".
  await db.schema
    .alterTable('tenants')
    .addColumn('onboarding_step', 'int2', (c) => c.notNull().defaultTo(0))
    .addColumn('onboarding_completed_at', 'timestamptz')
    .execute();
  await sql`
    alter table tenants add constraint tenants_onboarding_step_check
    check (onboarding_step between 0 and 3)
  `.execute(db);
  // Restaurants that exist already set themselves up on the settings screens.
  await sql`update tenants set onboarding_step = 3, onboarding_completed_at = now()`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('tenants')
    .dropColumn('onboarding_step')
    .dropColumn('onboarding_completed_at')
    .execute();
}
