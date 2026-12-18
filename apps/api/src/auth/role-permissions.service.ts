import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { ApiException } from '../common/api-error.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import { RequestContext } from '../logging/request-context.js';
import type { AuthContext } from './auth.types.js';
import {
  EDITABLE_ROLES,
  type EditableRole,
  effectivePermissions,
  OWNER_ONLY,
  PERMISSION_GROUPS,
  PERMISSIONS,
  type Permission,
  permissionsFor,
} from './permissions.js';

export const editableRoleSchema = z.enum(EDITABLE_ROLES, {
  error: 'Choose manager, cashier, waiter or kitchen.',
});

export const setRolePermissionsSchema = z.object({
  /** Everything the role may do. Anything left out is switched off. */
  permissions: z
    .array(z.enum(PERMISSIONS, { error: 'Unknown permission.' }))
    .max(PERMISSIONS.length),
});
export type SetRolePermissionsInput = z.infer<typeof setRolePermissionsSchema>;

const permissionKey = z.enum(PERMISSIONS);
export const rolePermissionsSchema = z.object({
  /** The permissions, grouped as the settings screen shows them. */
  groups: z.array(
    z.object({
      name: z.string(),
      permissions: z.array(
        z.object({
          key: permissionKey,
          label: z.string(),
          description: z.string(),
          /** True for what only the owner can ever do. */
          ownerOnly: z.boolean(),
        }),
      ),
    }),
  ),
  roles: z.array(
    z.object({
      role: z.enum(['owner', ...EDITABLE_ROLES]),
      /** False for the owner, who always has everything. */
      editable: z.boolean(),
      permissions: z.array(permissionKey),
      /** The built-in set, which "reset" puts back. */
      defaults: z.array(permissionKey),
      /** True when the owner has changed this role from the built-in set. */
      changed: z.boolean(),
    }),
  ),
});
export type RolePermissions = z.infer<typeof rolePermissionsSchema>;

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((value) => b.includes(value));

/**
 * What each role may do in one restaurant. The owner switches permissions on
 * and off for the other roles; a change applies to a person's very next request.
 */
@Injectable()
export class RolePermissionsService {
  constructor(private readonly tenantDb: TenantDbService) {}

  async get(): Promise<RolePermissions> {
    const stored = await this.tenantDb.run((trx) =>
      trx
        .selectFrom('role_permissions')
        .select(['role', 'permissions'])
        .execute(),
    );
    return {
      groups: PERMISSION_GROUPS.map((group) => ({
        name: group.name,
        permissions: group.permissions.map((permission) => ({
          ...permission,
          ownerOnly: OWNER_ONLY.includes(permission.key),
        })),
      })),
      roles: (['owner', ...EDITABLE_ROLES] as const).map((role) => {
        const row = stored.find((r) => r.role === role);
        const permissions = effectivePermissions(role, row?.permissions);
        const defaults = [...permissionsFor(role)];
        return {
          role,
          editable: role !== 'owner',
          permissions,
          defaults,
          changed: !sameSet(permissions, defaults),
        };
      }),
    };
  }

  /** Sets everything a role may do. `null` puts the built-in set back. */
  async set(
    actor: AuthContext,
    role: EditableRole,
    permissions: Permission[] | null,
  ): Promise<RolePermissions> {
    // Deciding what staff may do is the owner's alone: otherwise a manager
    // could give their own role whatever they liked.
    if (actor.role !== 'owner') {
      throw new ApiException(
        403,
        'FORBIDDEN',
        'Only an owner can change what a role may do.',
      );
    }
    const blocked = (permissions ?? []).filter((p) => OWNER_ONLY.includes(p));
    if (blocked.length > 0) {
      throw new ApiException(
        400,
        'VALIDATION_FAILED',
        'Request validation failed',
        [
          {
            field: 'permissions',
            message:
              'Managing the business and the subscription stays with the owner.',
          },
        ],
      );
    }
    await this.tenantDb.run(async (trx) => {
      const current = await trx
        .selectFrom('role_permissions')
        .select('permissions')
        .where('role', '=', role)
        .forUpdate()
        .executeTakeFirst();
      const before = effectivePermissions(role, current?.permissions);
      const after =
        permissions === null
          ? [...permissionsFor(role)]
          : PERMISSIONS.filter((p) => permissions.includes(p));
      if (permissions === null || sameSet(after, permissionsFor(role))) {
        await trx
          .deleteFrom('role_permissions')
          .where('role', '=', role)
          .execute();
      } else {
        await trx
          .insertInto('role_permissions')
          .values({
            tenant_id: actor.tenantId,
            role,
            permissions: JSON.stringify(after),
            updated_by: actor.userId,
          })
          .onConflict((oc) =>
            oc.columns(['tenant_id', 'role']).doUpdateSet({
              permissions: JSON.stringify(after),
              updated_by: actor.userId,
              updated_at: new Date(),
            }),
          )
          .execute();
      }
      const added = after.filter((p) => !before.includes(p));
      const removed = before.filter((p) => !after.includes(p));
      if (added.length === 0 && removed.length === 0) return;
      const request = RequestContext.get();
      await trx
        .insertInto('audit_logs')
        .values({
          tenant_id: actor.tenantId,
          user_id: actor.userId,
          action: 'role.permissions_updated',
          ip: request?.ip ?? null,
          user_agent: request?.userAgent ?? null,
          metadata: JSON.stringify({
            role,
            added,
            removed,
            reset: permissions === null,
          }),
        })
        .execute();
    });
    return this.get();
  }
}
