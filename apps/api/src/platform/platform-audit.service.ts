import { Injectable } from '@nestjs/common';
import type { Kysely, Transaction } from 'kysely';
import { describeDevice } from '../common/device.js';
import {
  type Paginated,
  paginated,
  toLimitOffset,
} from '../common/pagination.js';
import { PlatformDbService } from '../database/platform-db.service.js';
import type { Database } from '../database/types.js';
import { RequestContext } from '../logging/request-context.js';
import type {
  ListPlatformAuditQuery,
  PlatformAuditEntry,
} from './platform.schemas.js';
import type { PlatformAuth } from './platform.types.js';

export interface AuditRecord {
  /** Who did it. Empty for something the system did on its own. */
  actor?: Pick<PlatformAuth, 'userId' | 'name'> | null;
  action: string;
  restaurant?: { id: string; name: string } | null;
  /** What the action was about when it is not a restaurant, for example a setting key. */
  target?: string | null;
  /** Never put a password, a token or a payment secret in these. */
  oldValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
  note?: string | null;
}

const INDIA = '+05:30';
// A sign-in code is a secret; a plan code or a PIN code is not.
const SECRET =
  /pass(word|code)?|token|secret|hash|otp|^(login|signIn|verification)?code$/i;

/** Drops anything that looks like a secret, in case a caller passes one by mistake. */
export function withoutSecrets(
  values: Record<string, unknown> | null | undefined,
): string | null {
  if (!values) return null;
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(values).filter(([key]) => !SECRET.test(key)),
    ),
  );
}

/**
 * The platform audit log: who in the platform team did what. Every sensitive
 * action in the platform area writes here through `record`. There is no way
 * to change or remove an entry, here or anywhere else.
 */
@Injectable()
export class PlatformAuditService {
  constructor(private readonly platform: PlatformDbService) {}

  /** Adds an entry. Pass the transaction of the change itself, so both happen or neither. */
  async record(
    db: Kysely<Database> | Transaction<Database>,
    entry: AuditRecord,
  ): Promise<void> {
    const request = RequestContext.get();
    await db
      .insertInto('platform_audit_logs')
      .values({
        actor_id: entry.actor?.userId ?? null,
        actor_name: entry.actor?.name ?? 'System',
        action: entry.action,
        restaurant_id: entry.restaurant?.id ?? null,
        restaurant_name: entry.restaurant?.name ?? null,
        target: entry.target ?? null,
        old_values: withoutSecrets(entry.oldValues),
        new_values: withoutSecrets(entry.newValues),
        note: entry.note ?? null,
        ip: request?.ip ?? null,
        user_agent: request?.userAgent ?? null,
      })
      .execute();
  }

  private filtered(query: Omit<ListPlatformAuditQuery, 'page' | 'pageSize'>) {
    // A day runs from midnight to midnight in India time.
    const from = query.from
      ? new Date(`${query.from}T00:00:00${INDIA}`)
      : undefined;
    const until = query.to
      ? new Date(
          new Date(`${query.to}T00:00:00${INDIA}`).getTime() + 24 * 3_600_000,
        )
      : undefined;
    let base = this.platform.db.selectFrom('platform_audit_logs');
    if (query.actorId) base = base.where('actor_id', '=', query.actorId);
    if (query.restaurantId)
      base = base.where('restaurant_id', '=', query.restaurantId);
    if (query.action) base = base.where('action', '=', query.action);
    if (query.area) base = base.where('action', 'like', `${query.area}.%`);
    if (from) base = base.where('created_at', '>=', from);
    if (until) base = base.where('created_at', '<', until);
    return base;
  }

  async list(
    query: ListPlatformAuditQuery,
  ): Promise<Paginated<PlatformAuditEntry>> {
    const { limit, offset } = toLimitOffset(query);
    const base = this.filtered(query);
    const [{ total }, rows] = await Promise.all([
      base
        .select((eb) => eb.fn.countAll<string>().as('total'))
        .executeTakeFirstOrThrow(),
      base
        .selectAll()
        .orderBy('created_at', query.sort.direction)
        .orderBy('id')
        .limit(limit)
        .offset(offset)
        .execute(),
    ]);
    return paginated(rows.map(toEntry), Number(total), query);
  }

  async one(id: string): Promise<PlatformAuditEntry | undefined> {
    const row = await this.platform.db
      .selectFrom('platform_audit_logs')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    return row && toEntry(row);
  }

  /** Up to 10,000 entries as CSV. The export is itself written to the log. */
  async exportCsv(
    actor: PlatformAuth,
    query: Omit<ListPlatformAuditQuery, 'page' | 'pageSize'>,
  ): Promise<string> {
    const rows = await this.filtered(query)
      .selectAll()
      .orderBy('created_at', 'desc')
      .limit(10_000)
      .execute();
    await this.record(this.platform.db, {
      actor,
      action: 'audit.exported',
      newValues: {
        rows: rows.length,
        from: query.from ?? null,
        to: query.to ?? null,
      },
    });
    const header = [
      'Time (UTC)',
      'Who',
      'Action',
      'Restaurant',
      'About',
      'Note',
      'Before',
      'After',
      'IP address',
    ];
    const lines = rows.map((row) =>
      [
        row.created_at.toISOString(),
        row.actor_name,
        row.action,
        row.restaurant_name ?? '',
        row.target ?? '',
        row.note ?? '',
        row.old_values ? JSON.stringify(row.old_values) : '',
        row.new_values ? JSON.stringify(row.new_values) : '',
        row.ip ?? '',
      ]
        .map(csvCell)
        .join(','),
    );
    return [header.join(','), ...lines].join('\r\n') + '\r\n';
  }
}

/** Quotes a value for CSV, and stops a spreadsheet from running it as a formula. */
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

function toEntry(row: {
  id: string;
  actor_id: string | null;
  actor_name: string;
  action: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  target: string | null;
  old_values: unknown;
  new_values: unknown;
  note: string | null;
  ip: string | null;
  user_agent: string | null;
  created_at: Date;
}): PlatformAuditEntry {
  return {
    id: row.id,
    action: row.action,
    actor: { id: row.actor_id, name: row.actor_name },
    restaurant:
      row.restaurant_id && row.restaurant_name
        ? { id: row.restaurant_id, name: row.restaurant_name }
        : null,
    target: row.target,
    before: (row.old_values ?? null) as Record<string, unknown> | null,
    after: (row.new_values ?? null) as Record<string, unknown> | null,
    note: row.note,
    ip: row.ip,
    device: describeDevice(row.user_agent),
    createdAt: row.created_at.toISOString(),
  };
}
