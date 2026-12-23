import { Injectable } from '@nestjs/common';
import type { Transaction } from 'kysely';
import { ApiException } from '../common/api-error.js';
import { PlatformDbService } from '../database/platform-db.service.js';
import type { Database } from '../database/types.js';
import { PlatformAuditService } from './platform-audit.service.js';
import type { Announcement, AnnouncementInput } from './platform.schemas.js';
import type { PlatformAuth } from './platform.types.js';

const notFound = () =>
  new ApiException(404, 'NOT_FOUND', 'Announcement not found.');

export function stateOf(
  row: { starts_at: Date; ends_at: Date; cancelled_at: Date | null },
  now = new Date(),
): Announcement['state'] {
  if (row.cancelled_at) return 'cancelled';
  if (row.ends_at <= now) return 'ended';
  return row.starts_at <= now ? 'live' : 'scheduled';
}

/** Messages from the platform team to restaurants: writing, scheduling and cancelling them. */
@Injectable()
export class AnnouncementsService {
  constructor(
    private readonly platform: PlatformDbService,
    private readonly audit: PlatformAuditService,
  ) {}

  async list(): Promise<Announcement[]> {
    const db = this.platform.db;
    const [rows, audience] = await Promise.all([
      db
        .selectFrom('announcements')
        .leftJoin(
          'platform_users',
          'platform_users.id',
          'announcements.created_by',
        )
        .selectAll('announcements')
        .select('platform_users.name as author')
        .orderBy('announcements.starts_at', 'desc')
        .limit(200)
        .execute(),
      db
        .selectFrom('announcement_tenants')
        .innerJoin('tenants', 'tenants.id', 'announcement_tenants.tenant_id')
        .select([
          'announcement_tenants.announcement_id',
          'tenants.id',
          'tenants.name',
        ])
        .orderBy('tenants.name')
        .execute(),
    ]);
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      body: row.body,
      level: row.level,
      audience: row.audience,
      restaurants: audience
        .filter((a) => a.announcement_id === row.id)
        .map((a) => ({ id: a.id, name: a.name })),
      startsAt: row.starts_at.toISOString(),
      endsAt: row.ends_at.toISOString(),
      state: stateOf(row),
      createdBy: row.author,
      createdAt: row.created_at.toISOString(),
    }));
  }

  async create(
    actor: PlatformAuth,
    input: AnnouncementInput,
  ): Promise<Announcement> {
    const id = await this.platform.db.transaction().execute(async (trx) => {
      const row = await trx
        .insertInto('announcements')
        .values({ ...columns(input), created_by: actor.userId })
        .returning('id')
        .executeTakeFirstOrThrow();
      await this.setAudience(trx, row.id, input);
      await this.audit.record(trx, {
        actor,
        action: 'announcement.created',
        target: input.title,
        newValues: summary(input),
      });
      return row.id;
    });
    return this.one(id);
  }

  /** Changes an announcement that has not ended or been cancelled. */
  async update(
    actor: PlatformAuth,
    id: string,
    input: AnnouncementInput,
  ): Promise<Announcement> {
    const before = await this.one(id);
    await this.platform.db.transaction().execute(async (trx) => {
      const row = await this.editable(trx, id);
      await trx
        .updateTable('announcements')
        .set(columns(input))
        .where('id', '=', row.id)
        .execute();
      await trx
        .deleteFrom('announcement_tenants')
        .where('announcement_id', '=', id)
        .execute();
      await this.setAudience(trx, id, input);
      await this.audit.record(trx, {
        actor,
        action: 'announcement.changed',
        target: input.title,
        oldValues: {
          title: before.title,
          body: before.body,
          level: before.level,
          audience: before.audience,
          restaurants: before.restaurants.length,
          startsAt: before.startsAt,
          endsAt: before.endsAt,
        },
        newValues: summary(input),
      });
    });
    return this.one(id);
  }

  /** Takes an announcement down at once. It stays in the history. */
  async cancel(actor: PlatformAuth, id: string): Promise<Announcement> {
    await this.platform.db.transaction().execute(async (trx) => {
      const row = await this.editable(trx, id);
      await trx
        .updateTable('announcements')
        .set({ cancelled_at: new Date() })
        .where('id', '=', id)
        .execute();
      await this.audit.record(trx, {
        actor,
        action: 'announcement.cancelled',
        target: row.title,
      });
    });
    return this.one(id);
  }

  private async one(id: string): Promise<Announcement> {
    const found = (await this.list()).find((a) => a.id === id);
    if (!found) throw notFound();
    return found;
  }

  private async editable(trx: Transaction<Database>, id: string) {
    const row = await trx
      .selectFrom('announcements')
      .selectAll()
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst();
    if (!row) throw notFound();
    const state = stateOf(row);
    if (state === 'cancelled' || state === 'ended')
      throw new ApiException(
        409,
        'ANNOUNCEMENT_CLOSED',
        state === 'ended'
          ? 'This announcement has ended. Write a new one.'
          : 'This announcement was cancelled. Write a new one.',
      );
    return row;
  }

  private async setAudience(
    trx: Transaction<Database>,
    id: string,
    input: AnnouncementInput,
  ): Promise<void> {
    if (input.audience !== 'selected') return;
    const ids = [...new Set(input.restaurantIds)];
    const known = await trx
      .selectFrom('tenants')
      .select('id')
      .where('id', 'in', ids)
      .execute();
    if (known.length !== ids.length)
      throw new ApiException(
        400,
        'VALIDATION_FAILED',
        'One of the restaurants no longer exists.',
        [{ field: 'restaurantIds', message: 'Choose the restaurants again.' }],
      );
    await trx
      .insertInto('announcement_tenants')
      .values(ids.map((tenant_id) => ({ announcement_id: id, tenant_id })))
      .execute();
  }
}

const columns = (input: AnnouncementInput) => ({
  title: input.title,
  body: input.body,
  level: input.level,
  audience: input.audience,
  starts_at: new Date(input.startsAt),
  ends_at: new Date(input.endsAt),
});

const summary = (input: AnnouncementInput) => ({
  title: input.title,
  body: input.body,
  level: input.level,
  audience: input.audience,
  restaurants:
    input.audience === 'selected' ? input.restaurantIds.length : null,
  startsAt: input.startsAt,
  endsAt: input.endsAt,
});
