// Creates the first platform owner, or sends an owner a new password link.
// The platform area has no sign-up page on purpose: this command, run by
// someone with access to the server, is the only way in.
//
// Usage (from apps/api):
//   pnpm platform:owner -- --name "Asha Verma" --email asha@example.com
//
// It prints a link, valid for 48 hours, with which the person chooses their
// password. Nothing secret is stored in shell history or in a file.
import '../config/load-env.js';
import { createHash, randomBytes } from 'node:crypto';
import { Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';
import type { Database } from '../database/types.js';
import { SET_PASSWORD_MS } from './platform.types.js';

function option(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index > -1 ? process.argv[index + 1] : undefined;
}

async function main(): Promise<void> {
  const name = option('name')?.trim();
  const email = option('email')?.trim().toLowerCase();
  if (!name || !email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    throw new Error(
      'Give a name and an email: pnpm platform:owner -- --name "Asha Verma" --email asha@example.com',
    );
  }
  const url = process.env.DATABASE_PLATFORM_URL;
  if (!url) throw new Error('DATABASE_PLATFORM_URL is not set. Check .env.');
  const db = new Kysely<Database>({
    dialect: new PostgresDialect({
      pool: new pg.Pool({ connectionString: url, max: 1 }),
    }),
  });
  try {
    const token = randomBytes(32).toString('base64url');
    const outcome = await db.transaction().execute(async (trx) => {
      const existing = await trx
        .selectFrom('platform_users')
        .select(['id', 'role', 'status'])
        .where('email', '=', email)
        .executeTakeFirst();
      if (existing && existing.role !== 'owner')
        throw new Error(
          `${email} is in the team as ${existing.role}. An owner changes roles from the Team screen.`,
        );
      const user =
        existing ??
        (await trx
          .insertInto('platform_users')
          .values({ name, email, role: 'owner' })
          .returning(['id', 'role', 'status'])
          .executeTakeFirstOrThrow());
      if (user.status === 'deactivated')
        await trx
          .updateTable('platform_users')
          .set({ status: 'invited', deactivated_at: null })
          .where('id', '=', user.id)
          .execute();
      await trx
        .updateTable('platform_auth_tokens')
        .set({ used_at: new Date() })
        .where('user_id', '=', user.id)
        .where('used_at', 'is', null)
        .execute();
      await trx
        .insertInto('platform_auth_tokens')
        .values({
          user_id: user.id,
          purpose: 'set_password',
          token_hash: createHash('sha256').update(token).digest('hex'),
          expires_at: new Date(Date.now() + SET_PASSWORD_MS),
        })
        .execute();
      await trx
        .insertInto('platform_audit_logs')
        .values({
          actor_id: null,
          actor_name: 'Server command',
          action: existing ? 'team.password_link_sent' : 'team.owner_created',
          target: name,
          new_values: JSON.stringify({ email, role: 'owner' }),
        })
        .execute();
      return existing ? 'A new password link for' : 'Created platform owner';
    });
    const web = (process.env.WEB_URL ?? 'http://localhost:3000').replace(
      /\/+$/,
      '',
    );
    console.log(`${outcome} ${email}.`);
    console.log('Open this link within 48 hours to choose the password:');
    console.log(`${web}/platform/set-password?token=${token}`);
  } finally {
    await db.destroy();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
