import { Injectable } from '@nestjs/common';
import type { Transaction } from 'kysely';
import { ApiException } from '../common/api-error.js';
import { diff } from '../common/changes.js';
import { PlatformDbService } from '../database/platform-db.service.js';
import type { Database } from '../database/types.js';
import { MailService } from '../mail/mail.service.js';
import { noticeEmail } from '../mail/templates.js';
import { PlatformAuditService } from './platform-audit.service.js';
import { PlatformAuthService } from './platform-auth.service.js';
import type {
  InviteInput,
  Member,
  UpdateMemberInput,
} from './platform.schemas.js';
import { type PlatformAuth, SET_PASSWORD_MS } from './platform.types.js';

const notFound = () =>
  new ApiException(404, 'NOT_FOUND', 'Team member not found.');

/**
 * The platform team: the people who may enter the platform area. They are
 * kept in their own table. A restaurant user is a different kind of account
 * and can never be given a platform role.
 */
@Injectable()
export class TeamService {
  constructor(
    private readonly platform: PlatformDbService,
    private readonly audit: PlatformAuditService,
    private readonly auth: PlatformAuthService,
    private readonly mail: MailService,
  ) {}

  async list(actor: PlatformAuth): Promise<Member[]> {
    const rows = await this.platform.db
      .selectFrom('platform_users')
      .selectAll()
      .orderBy('created_at')
      .execute();
    return rows.map((row) => toMember(row, actor));
  }

  async invite(actor: PlatformAuth, input: InviteInput): Promise<Member> {
    let row;
    try {
      row = await this.platform.db.transaction().execute(async (trx) => {
        const created = await trx
          .insertInto('platform_users')
          .values({
            name: input.name,
            email: input.email,
            role: input.role,
            invited_by: actor.userId,
          })
          .returningAll()
          .executeTakeFirstOrThrow();
        await this.audit.record(trx, {
          actor,
          action: 'team.invited',
          target: created.name,
          newValues: { email: created.email, role: created.role },
        });
        return created;
      });
    } catch (error) {
      if ((error as { code?: string }).code === '23505')
        throw new ApiException(
          409,
          'EMAIL_TAKEN',
          'Someone in the team already has this email.',
          [{ field: 'email', message: 'Already in the team.' }],
        );
      throw error;
    }
    await this.sendLink(row, actor.name, true);
    return toMember(row, actor);
  }

  async update(
    actor: PlatformAuth,
    id: string,
    input: UpdateMemberInput,
  ): Promise<Member> {
    return this.platform.db.transaction().execute(async (trx) => {
      const before = await this.locked(trx, id);
      if (
        input.role &&
        input.role !== 'owner' &&
        before.role === 'owner' &&
        before.status === 'active'
      )
        await this.keepAnOwner(trx, id);
      const changes = diff(before, input);
      if (Object.keys(changes).length === 0) return toMember(before, actor);
      const after = await trx
        .updateTable('platform_users')
        .set(input)
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.audit.record(trx, {
        actor,
        action: changes.role ? 'team.role_changed' : 'team.changed',
        target: after.name,
        oldValues: Object.fromEntries(
          Object.entries(changes).map(([k, v]) => [k, v.from]),
        ),
        newValues: Object.fromEntries(
          Object.entries(changes).map(([k, v]) => [k, v.to]),
        ),
      });
      return toMember(after, actor);
    });
  }

  /** Stops the person signing in, and ends the sessions they have open. */
  async deactivate(actor: PlatformAuth, id: string): Promise<Member> {
    if (id === actor.userId)
      throw new ApiException(
        409,
        'CANNOT_DEACTIVATE_SELF',
        'You cannot deactivate your own account. Ask another owner.',
      );
    return this.platform.db.transaction().execute(async (trx) => {
      const before = await this.locked(trx, id);
      if (before.status === 'deactivated') return toMember(before, actor);
      if (before.role === 'owner' && before.status === 'active')
        await this.keepAnOwner(trx, id);
      const after = await trx
        .updateTable('platform_users')
        .set({ status: 'deactivated', deactivated_at: new Date() })
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await trx
        .updateTable('platform_sessions')
        .set({ revoked_at: new Date() })
        .where('user_id', '=', id)
        .where('revoked_at', 'is', null)
        .execute();
      await trx
        .updateTable('platform_auth_tokens')
        .set({ used_at: new Date() })
        .where('user_id', '=', id)
        .where('used_at', 'is', null)
        .execute();
      await this.audit.record(trx, {
        actor,
        action: 'team.deactivated',
        target: after.name,
      });
      return toMember(after, actor);
    });
  }

  async reactivate(actor: PlatformAuth, id: string): Promise<Member> {
    return this.platform.db.transaction().execute(async (trx) => {
      const before = await this.locked(trx, id);
      if (before.status !== 'deactivated') return toMember(before, actor);
      const after = await trx
        .updateTable('platform_users')
        .set({
          // Someone who never chose a password goes back to "invited".
          status: before.password_hash ? 'active' : 'invited',
          deactivated_at: null,
          failed_login_count: 0,
          locked_until: null,
        })
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.audit.record(trx, {
        actor,
        action: 'team.reactivated',
        target: after.name,
      });
      return toMember(after, actor);
    });
  }

  /** Emails a fresh link: the invitation again, or a way to choose a new password. */
  async resend(actor: PlatformAuth, id: string): Promise<void> {
    const row = await this.platform.db
      .selectFrom('platform_users')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    if (!row) throw notFound();
    if (row.status === 'deactivated')
      throw new ApiException(
        409,
        'MEMBER_DEACTIVATED',
        'Reactivate this person first.',
      );
    await this.sendLink(row, actor.name, row.status === 'invited');
    await this.audit.record(this.platform.db, {
      actor,
      action:
        row.status === 'invited'
          ? 'team.invitation_resent'
          : 'team.password_link_sent',
      target: row.name,
    });
  }

  private async sendLink(
    row: { id: string; name: string; email: string; role: string },
    from: string,
    invitation: boolean,
  ): Promise<void> {
    const url = await this.auth.passwordLink(row.id);
    const hours = SET_PASSWORD_MS / 3_600_000;
    this.mail.sendLater(
      noticeEmail(
        row.email,
        invitation
          ? {
              subject: 'You are invited to RMS Platform',
              heading: 'Join the RMS Platform team',
              paragraphs: [
                `Hello ${row.name},`,
                `${from} invited you to the RMS Platform administrator area as ${row.role}.`,
                `Choose your password to start. This link works once and for ${hours} hours.`,
              ],
              button: { label: 'Choose password', url },
              footnote:
                'Every sign-in also asks for a code sent to this email address.',
            }
          : {
              subject: 'Choose a new password for RMS Platform',
              heading: 'Choose a new password',
              paragraphs: [
                `Hello ${row.name},`,
                `${from} sent you this link to choose a new password. It works once and for ${hours} hours.`,
              ],
              button: { label: 'Choose password', url },
              footnote: 'If you did not expect this, tell a platform owner.',
            },
      ),
    );
  }

  private async locked(trx: Transaction<Database>, id: string) {
    const row = await trx
      .selectFrom('platform_users')
      .selectAll()
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst();
    if (!row) throw notFound();
    return row;
  }

  /** The platform must always have an owner who can sign in. */
  private async keepAnOwner(
    trx: Transaction<Database>,
    leavingId: string,
  ): Promise<void> {
    const others = await trx
      .selectFrom('platform_users')
      .select('id')
      .where('role', '=', 'owner')
      .where('status', '=', 'active')
      .where('id', '!=', leavingId)
      .forUpdate()
      .execute();
    if (others.length === 0)
      throw new ApiException(
        409,
        'LAST_OWNER',
        'This is the only active owner. Make someone else an owner first.',
      );
  }
}

function toMember(
  row: {
    id: string;
    name: string;
    email: string;
    role: Member['role'];
    status: Member['status'];
    last_login_at: Date | null;
    created_at: Date;
  },
  actor: PlatformAuth,
): Member {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    status: row.status,
    lastSignInAt: row.last_login_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
    you: row.id === actor.userId,
  };
}
