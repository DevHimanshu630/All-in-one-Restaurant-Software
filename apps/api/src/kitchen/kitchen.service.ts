import { Injectable } from '@nestjs/common';
import {
  type ExpressionBuilder,
  type Selectable,
  sql,
  type Transaction,
} from 'kysely';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException } from '../common/api-error.js';
import { businessDate, shiftDate } from '../common/business-time.js';
import {
  type Paginated,
  paginated,
  toLimitOffset,
} from '../common/pagination.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import type { Database, KotsTable } from '../database/types.js';
import { OrdersService } from '../orders/orders.service.js';
import { OutletAccessService } from '../outlets/outlet-access.service.js';
import { OutletSettingsService } from '../outlets/outlet-settings.service.js';
import { RealtimeService } from '../realtime/realtime.service.js';
import type {
  Board,
  KitchenHistoryQuery,
  KitchenTicket,
  Performance,
  PerformanceQuery,
  SeenInput,
  TicketActionInput,
} from './kitchen.schemas.js';
import { StationsService } from './stations.service.js';
import {
  OPEN_STATUSES,
  type TicketStep,
  TicketsService,
} from './tickets.service.js';

type Trx = Transaction<Database>;
type KotRow = Selectable<KotsTable>;

const notFound = () =>
  new ApiException(404, 'NOT_FOUND', 'Kitchen ticket not found.');
/** The longest stretch the timing report covers at once. */
const MAX_REPORT_DAYS = 92;

interface Part {
  id: string;
  seq: number;
  business_date: string;
  created_at: Date;
  order_seq: number;
  hour: number;
  station_id: string | null;
  station_name: string | null;
  station_target: number | null;
  started_at: Date | null;
  ready_at: Date | null;
  done: boolean;
}

interface Measured {
  waitSeconds: number | null;
  prepSeconds: number;
  totalSeconds: number;
  late: boolean;
}

const average = (values: number[]) =>
  values.length === 0
    ? null
    : Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);

function timing(rows: Measured[]) {
  return {
    tickets: rows.length,
    avgWaitSeconds: average(
      rows.map((r) => r.waitSeconds).filter((v): v is number => v !== null),
    ),
    avgPrepSeconds: average(rows.map((r) => r.prepSeconds)),
    avgTotalSeconds: average(rows.map((r) => r.totalSeconds)),
    late: rows.filter((r) => r.late).length,
  };
}

/** The kitchen's own view of the tickets: what to cook, what is done, and how long it took. */
@Injectable()
export class KitchenService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly outletAccess: OutletAccessService,
    private readonly outletSettings: OutletSettingsService,
    private readonly orders: OrdersService,
    private readonly tickets: TicketsService,
    private readonly stations: StationsService,
    private readonly realtime: RealtimeService,
  ) {}

  /** Everything the kitchen screen shows, for all stations or one. */
  async board(
    actor: AuthContext,
    outletId: string,
    stationId?: string,
  ): Promise<Board> {
    await this.outletAccess.assert(actor, outletId);
    const { settings } = await this.outletSettings.getSettings(outletId);
    const outletTarget = settings.kitchenTargetMinutes || null;
    return this.tenantDb.run(async (trx) => {
      const stations = await this.stations.stations(
        trx,
        actor.tenantId,
        outletId,
      );
      if (stationId && !stations.some((s) => s.id === stationId)) {
        throw new ApiException(404, 'NOT_FOUND', 'Kitchen station not found.');
      }
      const withItems = (
        kind: 'new' | 'cancel',
        match: 'open' | 'ready' | 'unseen',
      ) =>
        trx
          .selectFrom('kots')
          .selectAll('kots')
          .where('kots.outlet_id', '=', outletId)
          .where('kots.kind', '=', kind)
          .where((eb) => {
            let items = eb
              .selectFrom('kot_items')
              .select('kot_items.id')
              .whereRef('kot_items.kot_id', '=', 'kots.id');
            if (stationId) items = items.where('station_id', '=', stationId);
            if (match === 'open') {
              items = items.where('status', 'in', OPEN_STATUSES);
            } else if (match === 'ready') {
              items = items.where('status', '=', 'ready');
            } else {
              items = items.where('seen_at', 'is', null);
            }
            return eb.exists(items);
          });
      const open = await withItems('new', 'open')
        .innerJoin('orders', 'orders.id', 'kots.order_id')
        .orderBy(sql`case when orders.priority = 'urgent' then 0 else 1 end`)
        .orderBy('kots.created_at')
        .orderBy('kots.seq')
        .limit(200)
        .execute();
      const openIds = new Set(open.map((kot) => kot.id));
      const ready = (
        await withItems('new', 'ready')
          .orderBy('kots.ready_at', 'desc')
          .orderBy('kots.created_at', 'desc')
          .limit(60)
          .execute()
      ).filter((kot) => !openIds.has(kot.id));
      const cancellations = await withItems('cancel', 'unseen')
        .orderBy('kots.created_at')
        .limit(100)
        .execute();
      const printer = await trx
        .selectFrom('printers')
        .select('paper_width')
        .where('outlet_id', '=', outletId)
        .where('purpose', '=', 'kitchen')
        .where('status', '=', 'active')
        .orderBy('is_default', 'desc')
        .executeTakeFirst();
      const options = { stationId, outletTarget };
      return {
        tickets: await this.tickets.toTickets(trx, open, options),
        ready: await this.tickets.toTickets(trx, ready, options),
        cancellations: await this.tickets.toTickets(
          trx,
          cancellations,
          options,
        ),
        stations,
        settings: {
          acceptStep: settings.kitchenAcceptStep,
          targetMinutes: outletTarget,
          kotPrinting: settings.kotPrinting,
          paperWidth: printer?.paper_width ?? '80mm',
        },
        serverTime: new Date().toISOString(),
      };
    });
  }

  /** Food that is ready and waiting to be served or handed over, longest waiting first. */
  async waiting(
    actor: AuthContext,
    outletId: string,
  ): Promise<KitchenTicket[]> {
    await this.outletAccess.assert(actor, outletId);
    return this.tenantDb.run(async (trx) => {
      const kots = await trx
        .selectFrom('kots')
        .selectAll('kots')
        .where('outlet_id', '=', outletId)
        .where('kind', '=', 'new')
        .where((eb) =>
          eb.exists(
            eb
              .selectFrom('kot_items')
              .select('kot_items.id')
              .whereRef('kot_items.kot_id', '=', 'kots.id')
              .where('status', '=', 'ready'),
          ),
        )
        .orderBy('created_at')
        .limit(100)
        .execute();
      return this.tickets.toTickets(trx, kots);
    });
  }

  async get(actor: AuthContext, kotId: string): Promise<KitchenTicket> {
    return this.tenantDb.run(async (trx) => {
      const kot = await this.find(trx, actor, kotId);
      return this.one(trx, kot);
    });
  }

  /**
   * Moves a ticket, or some of its items, on a step. The order follows: it
   * is "preparing" once cooking starts and "ready" when nothing is still on
   * its way.
   */
  async step(
    actor: AuthContext,
    kotId: string,
    step: TicketStep,
    input: TicketActionInput,
  ): Promise<KitchenTicket> {
    return this.tenantDb.run(async (trx) => {
      const found = await this.find(trx, actor, kotId);
      // The order is locked before its ticket, the same way round as when an
      // order is changed at the counter, so the two never wait on each other.
      const order = await this.orders.lock(trx, found.order_id);
      const items = await this.tickets.advance(trx, actor, kotId, step, input);
      await this.orders.event(trx, actor, order.id, `kitchen_${step}`, {
        ticket: found.seq,
        items: items.map((item) => ({
          name: item.name,
          quantity: item.quantity - item.cancelled_quantity,
        })),
      });
      const fresh = await this.orders.followKitchen(trx, actor, order);
      await this.orders.finishIfPaid(trx, actor, fresh);
      const after = await trx
        .selectFrom('orders')
        .select(['id', 'outlet_id', 'status'])
        .where('id', '=', order.id)
        .executeTakeFirstOrThrow();
      this.orders.announce(actor, after);
      this.realtime.announce(actor.tenantId, found.outlet_id, {
        topic: 'kot',
        action: step,
        kotId,
        orderId: order.id,
        number: found.seq,
        orderNumber: order.seq,
        orderType: order.order_type,
        tableName: order.table_name,
        waiterId: order.waiter_id,
        createdBy: order.created_by,
        items: items.map((item) => item.name),
      });
      return this.one(trx, await this.find(trx, actor, kotId));
    });
  }

  /** The kitchen confirms it saw a cancellation, and says whether the food was already made. */
  async seen(
    actor: AuthContext,
    kotId: string,
    input: SeenInput,
  ): Promise<KitchenTicket> {
    return this.tenantDb.run(async (trx) => {
      const kot = await this.find(trx, actor, kotId);
      if (kot.kind !== 'cancel') {
        throw new ApiException(
          409,
          'KOT_STATUS',
          'Only a cancellation is confirmed as seen.',
        );
      }
      let query = trx
        .updateTable('kot_items')
        .set({
          seen_at: new Date(),
          seen_by: actor.userId,
          wasted: input.wasted ?? false,
        })
        .where('kot_id', '=', kotId)
        .where('seen_at', 'is', null);
      if (input.stationId) {
        query = query.where('station_id', '=', input.stationId);
      }
      const marked = await query.returning(['name', 'quantity']).execute();
      if (marked.length > 0) {
        const left = await trx
          .selectFrom('kot_items')
          .select('id')
          .where('kot_id', '=', kotId)
          .where('seen_at', 'is', null)
          .limit(1)
          .executeTakeFirst();
        if (!left) {
          await trx
            .updateTable('kots')
            .set({ status: 'served' })
            .where('id', '=', kotId)
            .execute();
        }
        if (input.wasted) {
          // Food made and then cancelled is a loss the owner should be able to find.
          await this.stations.audit(
            trx,
            actor,
            'kitchen.cancelled_food_wasted',
            {
              outletId: kot.outlet_id,
              kotId,
              ticket: kot.seq,
              reason: kot.reason,
              items: marked,
            },
          );
        }
        this.realtime.announce(actor.tenantId, kot.outlet_id, {
          topic: 'kot',
          action: 'seen',
          kotId,
          orderId: kot.order_id,
        });
      }
      return this.one(trx, await this.find(trx, actor, kotId));
    });
  }

  /** Counts a paper copy. Any copy after the first is a duplicate. */
  async recordPrint(
    actor: AuthContext,
    kotId: string,
  ): Promise<{ duplicate: boolean; printCount: number }> {
    return this.tenantDb.run(async (trx) => {
      await this.find(trx, actor, kotId);
      const row = await trx
        .updateTable('kots')
        .set({ print_count: sql<number>`print_count + 1` })
        .where('id', '=', kotId)
        .returning('print_count')
        .executeTakeFirstOrThrow();
      return { duplicate: row.print_count > 1, printCount: row.print_count };
    });
  }

  /** Tickets the kitchen has finished with: ready, served or cancelled. */
  async history(
    actor: AuthContext,
    outletId: string,
    query: KitchenHistoryQuery,
  ): Promise<Paginated<KitchenTicket>> {
    await this.outletAccess.assert(actor, outletId);
    const { settings } = await this.outletSettings.getSettings(outletId);
    return this.tenantDb.run(async (trx) => {
      let base = trx
        .selectFrom('kots')
        .innerJoin('orders', 'orders.id', 'kots.order_id')
        .where('kots.outlet_id', '=', outletId)
        .where('kots.kind', '=', 'new');
      const cancelledItems = (
        eb: ExpressionBuilder<Database, 'kots' | 'orders'>,
      ) =>
        eb.exists(
          eb
            .selectFrom('kot_items')
            .select('kot_items.id')
            .whereRef('kot_items.kot_id', '=', 'kots.id')
            .where('kot_items.cancelled_quantity', '>', 0),
        );
      if (query.status === 'completed') {
        base = base.where('kots.status', 'in', ['ready', 'served']);
      } else if (query.status === 'cancelled') {
        base = base.where((eb) =>
          eb.or([eb('kots.status', '=', 'cancelled'), cancelledItems(eb)]),
        );
      } else {
        base = base.where((eb) =>
          eb.or([
            eb('kots.status', 'in', ['ready', 'served', 'cancelled']),
            cancelledItems(eb),
          ]),
        );
      }
      if (query.from) base = base.where('kots.business_date', '>=', query.from);
      if (query.to) base = base.where('kots.business_date', '<=', query.to);
      if (query.stationId) {
        const stationId = query.stationId;
        base = base.where((eb) =>
          eb.exists(
            eb
              .selectFrom('kot_items')
              .select('kot_items.id')
              .whereRef('kot_items.kot_id', '=', 'kots.id')
              .where('kot_items.station_id', '=', stationId),
          ),
        );
      }
      if (query.q) {
        const text = query.q.replace(/^#/, '');
        const number = /^\d{1,6}$/.test(text) ? Number(text) : -1;
        base = base.where((eb) =>
          eb.or([eb('kots.seq', '=', number), eb('orders.seq', '=', number)]),
        );
      }
      const { count } = await base
        .select((eb) => eb.fn.countAll<string>().as('count'))
        .executeTakeFirstOrThrow();
      const { limit, offset } = toLimitOffset(query);
      const rows = await base
        .selectAll('kots')
        .orderBy('kots.created_at', query.sort.direction)
        .orderBy('kots.id')
        .limit(limit)
        .offset(offset)
        .execute();
      return paginated(
        await this.tickets.toTickets(trx, rows, {
          stationId: query.stationId,
          outletTarget: settings.kitchenTargetMinutes || null,
        }),
        Number(count),
        query,
      );
    });
  }

  /**
   * How long the kitchen takes. A ticket is counted once everything on it
   * is ready; cancelled tickets and items are left out. With a station, only
   * that station's part of each ticket is measured.
   */
  async performance(
    actor: AuthContext,
    outletId: string,
    query: PerformanceQuery,
  ): Promise<Performance> {
    await this.outletAccess.assert(actor, outletId);
    const { settings } = await this.outletSettings.getSettings(outletId);
    const outletTarget = settings.kitchenTargetMinutes || null;
    return this.tenantDb.run(async (trx) => {
      const outlet = await trx
        .selectFrom('outlets')
        .select(['timezone', 'business_day_start'])
        .where('id', '=', outletId)
        .executeTakeFirstOrThrow();
      const today = businessDate(
        new Date(),
        outlet.timezone,
        outlet.business_day_start,
      );
      const to = query.to ?? today;
      const from = query.from ?? shiftDate(to, -6);
      if (from > to) {
        throw new ApiException(
          400,
          'VALIDATION_FAILED',
          'Request validation failed',
          [
            {
              field: 'from',
              message: 'The first day must not be after the last day.',
            },
          ],
        );
      }
      if (shiftDate(from, MAX_REPORT_DAYS) < to) {
        throw new ApiException(
          400,
          'VALIDATION_FAILED',
          'Request validation failed',
          [
            {
              field: 'from',
              message: `Choose at most ${MAX_REPORT_DAYS} days.`,
            },
          ],
        );
      }
      const { rows } = await sql<Part>`
        select k.id, k.seq, k.business_date, k.created_at, o.seq as order_seq,
          extract(hour from k.created_at at time zone ${outlet.timezone})::int as hour,
          i.station_id, max(i.station_name) as station_name,
          max(s.target_minutes) as station_target,
          min(i.preparing_at) as started_at, max(i.ready_at) as ready_at,
          bool_and(i.ready_at is not null) as done
        from kots k
        join orders o on o.id = k.order_id
        join kot_items i on i.kot_id = k.id
        left join kitchen_stations s on s.id = i.station_id
        where k.outlet_id = ${outletId} and k.kind = 'new' and k.status <> 'cancelled'
          and k.business_date between ${from} and ${to}
          and i.status <> 'cancelled'
          ${query.stationId ? sql`and i.station_id = ${query.stationId}` : sql``}
        group by k.id, o.seq, i.station_id
      `.execute(trx);

      const measure = (
        createdAt: Date,
        startedAt: Date | null,
        readyAt: Date,
        target: number | null,
      ): Measured => {
        const seconds = (a: Date, b: Date) =>
          Math.max(0, Math.round((b.getTime() - a.getTime()) / 1000));
        const totalSeconds = seconds(createdAt, readyAt);
        return {
          waitSeconds: startedAt ? seconds(createdAt, startedAt) : null,
          // With no "start" tap, all the time since the ticket arrived counts as preparation.
          prepSeconds: seconds(startedAt ?? createdAt, readyAt),
          totalSeconds,
          late: target !== null && totalSeconds > target * 60,
        };
      };

      // One entry per ticket: its stations taken together.
      const byTicket = new Map<string, Part[]>();
      for (const row of rows) {
        byTicket.set(row.id, [...(byTicket.get(row.id) ?? []), row]);
      }
      const whole: (Measured & { part: Part; target: number | null })[] = [];
      for (const parts of byTicket.values()) {
        if (!parts.every((part) => part.done && part.ready_at)) continue;
        const started = parts
          .map((part) => part.started_at)
          .filter((value): value is Date => value !== null)
          .sort((a, b) => a.getTime() - b.getTime())[0];
        const ready = parts
          .map((part) => part.ready_at as Date)
          .sort((a, b) => b.getTime() - a.getTime())[0];
        const own = parts
          .map((part) => part.station_target)
          .filter((value): value is number => value !== null);
        const target = own.length > 0 ? Math.min(...own) : outletTarget;
        const part = {
          ...parts[0],
          station_name: [
            ...new Set(parts.map((p) => p.station_name ?? 'Kitchen')),
          ].join(', '),
        };
        whole.push({
          ...measure(part.created_at, started ?? null, ready, target),
          part,
          target,
        });
      }
      const group = <K>(key: (entry: (typeof whole)[number]) => K) => {
        const groups = new Map<K, typeof whole>();
        for (const entry of whole) {
          groups.set(key(entry), [...(groups.get(key(entry)) ?? []), entry]);
        }
        return groups;
      };
      const stationGroups = new Map<
        string,
        { stationId: string | null; name: string; rows: Measured[] }
      >();
      for (const row of rows) {
        if (!row.done || !row.ready_at) continue;
        const key = row.station_id ?? 'none';
        const entry = stationGroups.get(key) ?? {
          stationId: row.station_id,
          name: row.station_name ?? 'Kitchen',
          rows: [],
        };
        entry.rows.push(
          measure(
            row.created_at,
            row.started_at,
            row.ready_at,
            row.station_target ?? outletTarget,
          ),
        );
        stationGroups.set(key, entry);
      }
      return {
        from,
        to,
        summary: timing(whole),
        byDay: [...group((e) => e.part.business_date)]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([date, entries]) => ({ date, ...timing(entries) })),
        byHour: [...group((e) => e.part.hour)]
          .sort(([a], [b]) => a - b)
          .map(([hour, entries]) => ({ hour, ...timing(entries) })),
        byStation: [...stationGroups.values()]
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((entry) => ({
            stationId: entry.stationId,
            name: entry.name,
            ...timing(entry.rows),
          })),
        lateTickets: whole
          .filter((entry) => entry.late)
          .sort((a, b) => b.totalSeconds - a.totalSeconds)
          .slice(0, 50)
          .map((entry) => ({
            id: entry.part.id,
            number: entry.part.seq,
            businessDate: entry.part.business_date,
            orderNumber: entry.part.order_seq,
            station: entry.part.station_name ?? 'Kitchen',
            createdAt: entry.part.created_at.toISOString(),
            totalSeconds: entry.totalSeconds,
            targetMinutes: entry.target as number,
          })),
      };
    });
  }

  /** A ticket the person may work with: in their restaurant, at an outlet they are assigned to. */
  private async find(
    trx: Trx,
    actor: AuthContext,
    kotId: string,
  ): Promise<KotRow> {
    const kot = await trx
      .selectFrom('kots')
      .selectAll()
      .where('id', '=', kotId)
      .executeTakeFirst();
    if (!kot) throw notFound();
    await this.outletAccess.assertIn(trx, actor, kot.outlet_id);
    return kot;
  }

  private async one(trx: Trx, kot: KotRow): Promise<KitchenTicket> {
    const { settings } = await this.outletSettings.getSettings(kot.outlet_id);
    const [ticket] = await this.tickets.toTickets(trx, [kot], {
      outletTarget: settings.kitchenTargetMinutes || null,
    });
    return ticket;
  }
}
