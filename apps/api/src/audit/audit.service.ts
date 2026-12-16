import { Injectable } from '@nestjs/common';
import { describeDevice } from '../common/device.js';
import {
  type Paginated,
  paginated,
  toLimitOffset,
} from '../common/pagination.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import {
  type AuditEntry,
  type ListAuditQuery,
  SIGN_IN_ACTIONS,
} from './audit.schemas.js';

const INDIA = '+05:30';

/**
 * Reads the audit log of one restaurant. There is deliberately no way to
 * change or remove an entry: not here, not in any other service, and the
 * database accounts the API uses are not allowed to either.
 */
@Injectable()
export class AuditService {
  constructor(private readonly tenantDb: TenantDbService) {}

  async list(query: ListAuditQuery): Promise<Paginated<AuditEntry>> {
    const { limit, offset } = toLimitOffset(query);
    // A day runs from midnight to midnight in India time.
    const from = query.from
      ? new Date(`${query.from}T00:00:00${INDIA}`)
      : undefined;
    const until = query.to
      ? new Date(
          new Date(`${query.to}T00:00:00${INDIA}`).getTime() + 24 * 3_600_000,
        )
      : undefined;

    return this.tenantDb.run(async (trx) => {
      let base = trx.selectFrom('audit_logs');
      if (query.type === 'sign_in')
        base = base.where('audit_logs.action', 'in', SIGN_IN_ACTIONS);
      if (query.type === 'changes')
        base = base.where('audit_logs.action', 'not in', SIGN_IN_ACTIONS);
      if (query.userId)
        base = base.where('audit_logs.user_id', '=', query.userId);
      if (from) base = base.where('audit_logs.created_at', '>=', from);
      if (until) base = base.where('audit_logs.created_at', '<', until);

      const [{ total }, rows] = await Promise.all([
        base
          .select((eb) => eb.fn.countAll<string>().as('total'))
          .executeTakeFirstOrThrow(),
        base
          .leftJoin('users', 'users.id', 'audit_logs.user_id')
          .select([
            'audit_logs.id',
            'audit_logs.action',
            'audit_logs.user_id',
            'audit_logs.metadata',
            'audit_logs.ip',
            'audit_logs.user_agent',
            'audit_logs.created_at',
            'users.name as user_name',
          ])
          .orderBy('audit_logs.created_at', query.sort.direction)
          .orderBy('audit_logs.id')
          .limit(limit)
          .offset(offset)
          .execute(),
      ]);

      return paginated(
        rows.map((row) => ({
          id: row.id,
          action: row.action,
          user:
            row.user_id && row.user_name
              ? { id: row.user_id, name: row.user_name }
              : null,
          details: (row.metadata ?? {}) as Record<string, unknown>,
          ip: row.ip,
          device: describeDevice(row.user_agent),
          createdAt: row.created_at.toISOString(),
        })),
        Number(total),
        query,
      );
    });
  }
}
