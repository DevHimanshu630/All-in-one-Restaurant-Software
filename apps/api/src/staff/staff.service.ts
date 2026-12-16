import { randomInt } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { type Selectable, sql, type Transaction } from 'kysely';
import type { AuthContext } from '../auth/auth.types.js';
import { hashPassword } from '../auth/password.js';
import { ApiException } from '../common/api-error.js';
import {
  type Paginated,
  paginated,
  toLimitOffset,
} from '../common/pagination.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import type { Database, UserRole, UsersTable } from '../database/types.js';
import { RequestContext } from '../logging/request-context.js';
import type {
  CreateStaffInput,
  ListStaffQuery,
  Staff,
  StaffWithPassword,
} from './staff.schemas.js';

type Trx = Transaction<Database>;
type UserRow = Selectable<UsersTable>;

// No 0/O, 1/l/I: a temporary password is read out or copied by hand.
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

export function temporaryPassword(): string {
  const group = () =>
    Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join(
      '',
    );
  return `${group()}-${group()}-${group()}`;
}

function toStaff(row: UserRow): Staff {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    mobile: row.mobile,
    role: row.role,
    status: row.status,
    mustChangePassword: row.must_change_password,
    lastLoginAt: row.last_login_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
    deactivatedAt: row.deactivated_at?.toISOString() ?? null,
    deactivationReason: row.deactivation_reason,
  };
}

const notFound = () =>
  new ApiException(404, 'NOT_FOUND', 'Staff member not found.');
const forbidden = (message: string) =>
  new ApiException(403, 'FORBIDDEN', message);
const conflict = (code: string, message: string) =>
  new ApiException(409, code, message);

/**
 * Staff accounts of one restaurant. Every query runs through the tenant
 * database connection, so it can only ever touch the caller's own restaurant.
 */
@Injectable()
export class StaffService {
  constructor(private readonly tenantDb: TenantDbService) {}

  async list(query: ListStaffQuery): Promise<Paginated<Staff>> {
    const column = { name: 'name', createdAt: 'created_at', role: 'role' }[
      query.sort.field
    ] as 'name' | 'created_at' | 'role';
    const { limit, offset } = toLimitOffset(query);

    return this.tenantDb.run(async (trx) => {
      let base = trx.selectFrom('users');
      if (query.status) base = base.where('status', '=', query.status);
      if (query.q) {
        const like = `%${query.q.replace(/[\\%_]/g, '\\$&')}%`;
        base = base.where((eb) =>
          eb.or([
            eb('name', 'ilike', like),
            eb('email', 'ilike', like),
            eb('mobile', 'like', like),
          ]),
        );
      }
      const [{ total }, rows] = await Promise.all([
        base
          .select((eb) => eb.fn.countAll<string>().as('total'))
          .executeTakeFirstOrThrow(),
        base
          .selectAll()
          .orderBy(column, query.sort.direction)
          .orderBy('id')
          .limit(limit)
          .offset(offset)
          .execute(),
      ]);
      return paginated(rows.map(toStaff), Number(total), query);
    });
  }

  /** Creates a staff account with a temporary password that is returned once. */
  async create(
    actor: AuthContext,
    input: CreateStaffInput,
  ): Promise<StaffWithPassword> {
    this.assertMayAssign(actor, input.role);
    const password = temporaryPassword();
    const passwordHash = await hashPassword(password);

    try {
      const row = await this.tenantDb.run(async (trx) => {
        const created = await trx
          .insertInto('users')
          .values({
            tenant_id: actor.tenantId,
            name: input.name,
            email: input.email ?? null,
            mobile: input.mobile ?? null,
            password_hash: passwordHash,
            role: input.role,
            must_change_password: true,
          })
          .returningAll()
          .executeTakeFirstOrThrow();
        await this.audit(trx, actor, 'staff.created', {
          staffId: created.id,
          role: created.role,
        });
        return created;
      });
      return { staff: toStaff(row), temporaryPassword: password };
    } catch (error) {
      const e = error as { code?: string; constraint?: string };
      if (e.code === '23505' && e.constraint === 'users_email_key') {
        throw new ApiException(
          409,
          'EMAIL_TAKEN',
          'This email is already registered.',
          [
            {
              field: 'email',
              message: 'This email is already used by another account.',
            },
          ],
        );
      }
      if (e.code === '23505' && e.constraint === 'users_mobile_key') {
        throw new ApiException(
          409,
          'MOBILE_TAKEN',
          'This mobile number is already registered.',
          [
            {
              field: 'mobile',
              message: 'This mobile number is already used by another account.',
            },
          ],
        );
      }
      throw error;
    }
  }

  async changeRole(
    actor: AuthContext,
    id: string,
    role: UserRole,
  ): Promise<Staff> {
    return this.tenantDb.run(async (trx) => {
      const target = await this.find(trx, id);
      this.assertMayManage(actor, target, 'change your own role');
      this.assertMayAssign(actor, role);
      if (target.role === role) return toStaff(target);
      if (target.role === 'owner') await this.assertNotLastOwner(trx, target);

      const updated = await trx
        .updateTable('users')
        .set({ role })
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.audit(trx, actor, 'staff.role_changed', {
        staffId: id,
        from: target.role,
        to: role,
      });
      return toStaff(updated);
    });
  }

  /** Switches an account off. The person is signed out everywhere at once; their history stays. */
  async deactivate(
    actor: AuthContext,
    id: string,
    reason: string,
  ): Promise<Staff> {
    return this.tenantDb.run(async (trx) => {
      const target = await this.find(trx, id);
      this.assertMayManage(actor, target, 'deactivate your own account');
      if (target.status === 'deactivated') return toStaff(target);
      if (target.role === 'owner') await this.assertNotLastOwner(trx, target);

      const updated = await trx
        .updateTable('users')
        .set({
          status: 'deactivated',
          deactivated_at: new Date(),
          deactivation_reason: reason,
        })
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await trx
        .updateTable('sessions')
        .set({ revoked_at: new Date() })
        .where('user_id', '=', id)
        .where('revoked_at', 'is', null)
        .execute();
      await this.audit(trx, actor, 'staff.deactivated', {
        staffId: id,
        reason,
      });
      return toStaff(updated);
    });
  }

  async reactivate(actor: AuthContext, id: string): Promise<Staff> {
    return this.tenantDb.run(async (trx) => {
      const target = await this.find(trx, id);
      this.assertMayManage(actor, target, 'reactivate your own account');
      if (target.status === 'active') return toStaff(target);

      const updated = await trx
        .updateTable('users')
        .set({
          status: 'active',
          deactivated_at: null,
          deactivation_reason: null,
          failed_login_count: 0,
          locked_until: null,
        })
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.audit(trx, actor, 'staff.reactivated', { staffId: id });
      return toStaff(updated);
    });
  }

  /** Gives a staff member a new temporary password, for when they forget theirs. */
  async resetPassword(
    actor: AuthContext,
    id: string,
  ): Promise<StaffWithPassword> {
    const password = temporaryPassword();
    const passwordHash = await hashPassword(password);
    return this.tenantDb.run(async (trx) => {
      const target = await this.find(trx, id);
      this.assertMayManage(
        actor,
        target,
        'reset your own password here. Use "Change password"',
      );

      const updated = await trx
        .updateTable('users')
        .set({
          password_hash: passwordHash,
          must_change_password: true,
          failed_login_count: 0,
          locked_until: null,
        })
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await trx
        .updateTable('sessions')
        .set({ revoked_at: new Date() })
        .where('user_id', '=', id)
        .where('revoked_at', 'is', null)
        .execute();
      await this.audit(trx, actor, 'staff.password_reset', { staffId: id });
      return { staff: toStaff(updated), temporaryPassword: password };
    });
  }

  /** Signs a staff member out on every device, for example when a phone is lost. */
  async signOutEverywhere(
    actor: AuthContext,
    id: string,
  ): Promise<{ ended: number }> {
    return this.tenantDb.run(async (trx) => {
      const target = await this.find(trx, id);
      this.assertMayManage(
        actor,
        target,
        'sign yourself out here. Use "Signed-in devices"',
      );
      const ended = await trx
        .updateTable('sessions')
        .set({ revoked_at: new Date() })
        .where('user_id', '=', id)
        .where('revoked_at', 'is', null)
        .returning('id')
        .execute();
      await this.audit(trx, actor, 'staff.signed_out', {
        staffId: id,
        count: ended.length,
      });
      return { ended: ended.length };
    });
  }

  private async find(trx: Trx, id: string): Promise<UserRow> {
    // FOR UPDATE: two people editing the same account take turns.
    const row = await trx
      .selectFrom('users')
      .selectAll()
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst();
    // A user of another restaurant is invisible here, so this is also the
    // answer for "exists, but not yours".
    if (!row) throw notFound();
    return row;
  }

  /** Nobody edits themselves here, and only an owner may edit an owner. */
  private assertMayManage(
    actor: AuthContext,
    target: UserRow,
    selfAction: string,
  ): void {
    if (target.id === actor.userId)
      throw forbidden(`You cannot ${selfAction}.`);
    if (target.role === 'owner' && actor.role !== 'owner') {
      throw forbidden("Only an owner can change an owner's account.");
    }
  }

  private assertMayAssign(actor: AuthContext, role: UserRole): void {
    if (role === 'owner' && actor.role !== 'owner') {
      throw forbidden('Only an owner can give someone the owner role.');
    }
  }

  /** A restaurant must always keep at least one active owner. */
  private async assertNotLastOwner(trx: Trx, target: UserRow): Promise<void> {
    if (target.status !== 'active') return;
    const owners = await trx
      .selectFrom('users')
      .select('id')
      .where('role', '=', 'owner')
      .where('status', '=', 'active')
      .forUpdate()
      .execute();
    if (owners.length <= 1) {
      throw conflict(
        'LAST_OWNER',
        'A restaurant must keep at least one active owner.',
      );
    }
  }

  private async audit(
    trx: Trx,
    actor: AuthContext,
    action: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    const request = RequestContext.get();
    await trx
      .insertInto('audit_logs')
      .values({
        tenant_id: actor.tenantId,
        user_id: actor.userId,
        action,
        ip: request?.ip ?? null,
        user_agent: request?.userAgent ?? null,
        metadata: sql`${JSON.stringify(metadata)}::jsonb` as unknown as string,
      })
      .execute();
  }
}
