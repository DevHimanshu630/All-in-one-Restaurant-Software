import type { Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  // Where an item's photo is kept in file storage, without the size suffix.
  // The files themselves are not in the database.
  await db.schema
    .alterTable('menu_items')
    .addColumn('image_key', 'text')
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('menu_items').dropColumn('image_key').execute();
}
