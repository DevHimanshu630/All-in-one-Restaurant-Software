import { Injectable } from '@nestjs/common';
import type { Selectable, Transaction } from 'kysely';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException } from '../common/api-error.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import type { Database, KitchenStationsTable } from '../database/types.js';
import { RequestContext } from '../logging/request-context.js';
import { OutletAccessService } from '../outlets/outlet-access.service.js';
import type {
  CreateStationInput,
  Routes,
  SetRoutesInput,
  Station,
  UpdateStationInput,
} from './kitchen.schemas.js';

type Trx = Transaction<Database>;
type StationRow = Selectable<KitchenStationsTable>;

export const DEFAULT_STATION_NAME = 'Main kitchen';
const OPEN = ['new', 'accepted', 'preparing'] as const;

const notFound = () =>
  new ApiException(404, 'NOT_FOUND', 'Kitchen station not found.');
const fieldError = (field: string, message: string) =>
  new ApiException(400, 'VALIDATION_FAILED', 'Request validation failed', [
    { field, message },
  ]);
const pgError = (error: unknown) =>
  (error ?? {}) as { code?: string; constraint?: string };

/**
 * The stations of an outlet's kitchen and which food each one cooks. Every
 * outlet has one default station, which takes whatever has no rule.
 */
@Injectable()
export class StationsService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly outletAccess: OutletAccessService,
  ) {}

  async list(actor: AuthContext, outletId: string): Promise<Station[]> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      return this.stations(trx, actor.tenantId, outletId);
    });
  }

  async create(
    actor: AuthContext,
    outletId: string,
    input: CreateStationInput,
  ): Promise<Station> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      await this.ensureDefault(trx, actor.tenantId, outletId);
      const last = await trx
        .selectFrom('kitchen_stations')
        .select((eb) => eb.fn.max('position').as('max'))
        .where('outlet_id', '=', outletId)
        .executeTakeFirst();
      const row = await this.unique(() =>
        trx
          .insertInto('kitchen_stations')
          .values({
            tenant_id: actor.tenantId,
            outlet_id: outletId,
            name: input.name,
            target_minutes: input.targetMinutes ?? null,
            position: (last?.max ?? 0) + 1,
          })
          .returningAll()
          .executeTakeFirstOrThrow(),
      );
      await this.audit(trx, actor, 'kitchen.station_created', {
        outletId,
        stationId: row.id,
        name: row.name,
      });
      return this.one(trx, actor.tenantId, outletId, row.id);
    });
  }

  async update(
    actor: AuthContext,
    stationId: string,
    input: UpdateStationInput,
  ): Promise<Station> {
    return this.tenantDb.run(async (trx) => {
      const station = await trx
        .selectFrom('kitchen_stations')
        .selectAll()
        .where('id', '=', stationId)
        .forUpdate()
        .executeTakeFirst();
      if (!station) throw notFound();
      await this.outletAccess.assertIn(trx, actor, station.outlet_id);
      const outletId = station.outlet_id;
      const changes: Record<string, { from: unknown; to: unknown }> = {};

      if (input.status === 'inactive' && station.status === 'active') {
        if (station.is_default || input.isDefault) {
          throw new ApiException(
            409,
            'STATION_IS_DEFAULT',
            'The default station cannot be turned off. Make another station the default first.',
          );
        }
        const busy = await trx
          .selectFrom('kot_items')
          .innerJoin('kots', 'kots.id', 'kot_items.kot_id')
          .select('kot_items.id')
          .where('kot_items.station_id', '=', stationId)
          .where('kots.kind', '=', 'new')
          .where('kot_items.status', 'in', OPEN)
          .limit(1)
          .executeTakeFirst();
        if (busy) {
          throw new ApiException(
            409,
            'STATION_BUSY',
            'This station still has tickets to cook. Turn it off when they are ready.',
          );
        }
      }
      if (input.isDefault && !station.is_default) {
        if ((input.status ?? station.status) !== 'active') {
          throw fieldError('isDefault', 'Turn the station on first.');
        }
        await trx
          .updateTable('kitchen_stations')
          .set({ is_default: false })
          .where('outlet_id', '=', outletId)
          .where('is_default', '=', true)
          .execute();
        changes.isDefault = { from: false, to: true };
      }
      if (input.name !== undefined && input.name !== station.name) {
        changes.name = { from: station.name, to: input.name };
      }
      if (input.status !== undefined && input.status !== station.status) {
        changes.status = { from: station.status, to: input.status };
      }
      if (
        input.targetMinutes !== undefined &&
        input.targetMinutes !== station.target_minutes
      ) {
        changes.targetMinutes = {
          from: station.target_minutes,
          to: input.targetMinutes,
        };
      }
      if (Object.keys(changes).length > 0) {
        await this.unique(() =>
          trx
            .updateTable('kitchen_stations')
            .set({
              name: input.name,
              status: input.status,
              target_minutes: input.targetMinutes,
              is_default: input.isDefault,
            })
            .where('id', '=', stationId)
            .execute(),
        );
        await this.audit(trx, actor, 'kitchen.station_updated', {
          outletId,
          stationId,
          name: input.name ?? station.name,
          changes,
        });
      }
      return this.one(trx, actor.tenantId, outletId, stationId);
    });
  }

  /** The menu, with the station each category and item goes to. */
  async routes(actor: AuthContext, outletId: string): Promise<Routes> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      const stations = await this.stations(trx, actor.tenantId, outletId);
      const rules = await trx
        .selectFrom('kitchen_routes')
        .select(['station_id', 'category_id', 'item_id'])
        .where('outlet_id', '=', outletId)
        .execute();
      const byCategory = new Map(
        rules.filter((r) => r.category_id).map((r) => [r.category_id, r]),
      );
      const byItem = new Map(
        rules.filter((r) => r.item_id).map((r) => [r.item_id, r]),
      );
      const categories = await trx
        .selectFrom('menu_categories')
        .select(['id', 'name'])
        .where('archived_at', 'is', null)
        .orderBy('position')
        .orderBy('name')
        .execute();
      const items = await trx
        .selectFrom('menu_items')
        .select(['id', 'name', 'category_id'])
        .where('archived_at', 'is', null)
        .orderBy('position')
        .orderBy('name')
        .execute();
      return {
        stations,
        categories: categories.map((category) => ({
          id: category.id,
          name: category.name,
          stationId: byCategory.get(category.id)?.station_id ?? null,
          items: items
            .filter((item) => item.category_id === category.id)
            .map((item) => ({
              id: item.id,
              name: item.name,
              stationId: byItem.get(item.id)?.station_id ?? null,
            })),
        })),
      };
    });
  }

  /**
   * Sets which station cooks what. Tickets already in the kitchen stay where
   * they are: only tickets sent from now on follow the new rules.
   */
  async setRoutes(
    actor: AuthContext,
    outletId: string,
    input: SetRoutesInput,
  ): Promise<Routes> {
    await this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      const stations = await trx
        .selectFrom('kitchen_stations')
        .select(['id', 'name', 'status'])
        .where('outlet_id', '=', outletId)
        .execute();
      const station = (id: string, field: string) => {
        const found = stations.find((s) => s.id === id);
        if (!found) throw fieldError(field, 'Choose a station of this outlet.');
        if (found.status !== 'active') {
          throw fieldError(field, `${found.name} is turned off.`);
        }
        return found;
      };
      const changed: { what: string; station: string | null }[] = [];
      const apply = async (
        column: 'category_id' | 'item_id',
        targetId: string,
        stationId: string | null,
        field: string,
        name: string,
      ) => {
        const current = await trx
          .selectFrom('kitchen_routes')
          .select(['id', 'station_id'])
          .where('outlet_id', '=', outletId)
          .where(column, '=', targetId)
          .executeTakeFirst();
        if ((current?.station_id ?? null) === stationId) return;
        if (current) {
          await trx
            .deleteFrom('kitchen_routes')
            .where('id', '=', current.id)
            .execute();
        }
        if (stationId) {
          const to = station(stationId, field);
          await trx
            .insertInto('kitchen_routes')
            .values({
              tenant_id: actor.tenantId,
              outlet_id: outletId,
              station_id: stationId,
              [column]: targetId,
            })
            .execute();
          changed.push({ what: name, station: to.name });
        } else {
          changed.push({ what: name, station: null });
        }
      };
      for (const [index, rule] of (input.categories ?? []).entries()) {
        const category = await trx
          .selectFrom('menu_categories')
          .select('name')
          .where('id', '=', rule.categoryId)
          .executeTakeFirst();
        if (!category) {
          throw fieldError(
            `categories.${index}.categoryId`,
            'Category not found.',
          );
        }
        await apply(
          'category_id',
          rule.categoryId,
          rule.stationId,
          `categories.${index}.stationId`,
          category.name,
        );
      }
      for (const [index, rule] of (input.items ?? []).entries()) {
        const item = await trx
          .selectFrom('menu_items')
          .select('name')
          .where('id', '=', rule.itemId)
          .executeTakeFirst();
        if (!item) throw fieldError(`items.${index}.itemId`, 'Item not found.');
        await apply(
          'item_id',
          rule.itemId,
          rule.stationId,
          `items.${index}.stationId`,
          item.name,
        );
      }
      if (changed.length > 0) {
        await this.audit(trx, actor, 'kitchen.routes_updated', {
          outletId,
          changed: changed.slice(0, 50),
          count: changed.length,
        });
      }
    });
    return this.routes(actor, outletId);
  }

  // --- Used when a ticket is made --------------------------------------------

  /** The outlet's default station, made the first time it is needed. */
  async ensureDefault(
    trx: Trx,
    tenantId: string,
    outletId: string,
  ): Promise<StationRow> {
    const find = () =>
      trx
        .selectFrom('kitchen_stations')
        .selectAll()
        .where('outlet_id', '=', outletId)
        .where('is_default', '=', true)
        .executeTakeFirst();
    const existing = await find();
    if (existing) return existing;
    await trx
      .insertInto('kitchen_stations')
      .values({
        tenant_id: tenantId,
        outlet_id: outletId,
        name: DEFAULT_STATION_NAME,
        is_default: true,
      })
      // Two first tickets at the same moment: one makes the station, the other finds it.
      .onConflict((oc) => oc.doNothing())
      .execute();
    return (await find()) as StationRow;
  }

  /**
   * The station each menu item is cooked at: the item's own rule, else its
   * category's rule, else the default station. A station that was turned off
   * hands its food to the default one.
   */
  async stationFor(
    trx: Trx,
    tenantId: string,
    outletId: string,
    itemIds: string[],
  ): Promise<Map<string, { id: string; name: string }>> {
    const fallback = await this.ensureDefault(trx, tenantId, outletId);
    const result = new Map<string, { id: string; name: string }>();
    if (itemIds.length === 0) return result;
    const stations = await trx
      .selectFrom('kitchen_stations')
      .select(['id', 'name'])
      .where('outlet_id', '=', outletId)
      .where('status', '=', 'active')
      .execute();
    const active = new Map(stations.map((s) => [s.id, s]));
    const items = await trx
      .selectFrom('menu_items')
      .select(['id', 'category_id'])
      .where('id', 'in', itemIds)
      .execute();
    const rules = await trx
      .selectFrom('kitchen_routes')
      .select(['station_id', 'category_id', 'item_id'])
      .where('outlet_id', '=', outletId)
      .execute();
    for (const item of items) {
      const own = rules.find((r) => r.item_id === item.id);
      const category = rules.find((r) => r.category_id === item.category_id);
      const station =
        (own && active.get(own.station_id)) ||
        (category && active.get(category.station_id)) ||
        fallback;
      result.set(item.id, { id: station.id, name: station.name });
    }
    for (const itemId of itemIds) {
      if (!result.has(itemId)) {
        result.set(itemId, { id: fallback.id, name: fallback.name });
      }
    }
    return result;
  }

  async stations(
    trx: Trx,
    tenantId: string,
    outletId: string,
  ): Promise<Station[]> {
    await this.ensureDefault(trx, tenantId, outletId);
    const rows = await trx
      .selectFrom('kitchen_stations')
      .selectAll()
      .where('outlet_id', '=', outletId)
      .orderBy('is_default', 'desc')
      .orderBy('position')
      .orderBy('name')
      .execute();
    const rules = await trx
      .selectFrom('kitchen_routes')
      .select(['station_id', 'category_id'])
      .where('outlet_id', '=', outletId)
      .execute();
    return rows.map((row) => ({
      id: row.id,
      outletId: row.outlet_id,
      name: row.name,
      isDefault: row.is_default,
      status: row.status,
      targetMinutes: row.target_minutes,
      categoryCount: rules.filter(
        (r) => r.station_id === row.id && r.category_id,
      ).length,
      itemCount: rules.filter((r) => r.station_id === row.id && !r.category_id)
        .length,
    }));
  }

  private async one(
    trx: Trx,
    tenantId: string,
    outletId: string,
    stationId: string,
  ): Promise<Station> {
    const all = await this.stations(trx, tenantId, outletId);
    const found = all.find((s) => s.id === stationId);
    if (!found) throw notFound();
    return found;
  }

  private async unique<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (pgError(error).constraint === 'kitchen_stations_outlet_name_key') {
        throw new ApiException(
          409,
          'STATION_NAME_TAKEN',
          'This outlet already has a station with this name.',
          [{ field: 'name', message: 'Use a different name.' }],
        );
      }
      throw error;
    }
  }

  async audit(
    trx: Trx,
    actor: AuthContext,
    action: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    const request = RequestContext.get();
    const outlet =
      typeof metadata.outletId === 'string'
        ? await trx
            .selectFrom('outlets')
            .select('name')
            .where('id', '=', metadata.outletId)
            .executeTakeFirst()
        : undefined;
    await trx
      .insertInto('audit_logs')
      .values({
        tenant_id: actor.tenantId,
        user_id: actor.userId,
        action,
        ip: request?.ip ?? null,
        user_agent: request?.userAgent ?? null,
        metadata: JSON.stringify({ ...metadata, outletName: outlet?.name }),
      })
      .execute();
  }
}
