import { PROVIDER_NAMES } from '../integrations/providers.js';
import { Injectable } from '@nestjs/common';
import { type Selectable, sql, type Transaction } from 'kysely';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException } from '../common/api-error.js';
import { businessDate } from '../common/business-time.js';
import type {
  Database,
  KotItemsTable,
  KotStatus,
  KotsTable,
  OrderStatus,
} from '../database/types.js';
import { RealtimeService } from '../realtime/realtime.service.js';
import type { KitchenTicket } from './kitchen.schemas.js';
import { StationsService } from './stations.service.js';

type Trx = Transaction<Database>;
type KotRow = Selectable<KotsTable>;
type KotItemRow = Selectable<KotItemsTable>;

/** A step a person can take on a ticket. `reopen` takes back a "ready" given by mistake. */
export type TicketStep =
  'accepted' | 'preparing' | 'ready' | 'served' | 'reopen';

/** The statuses an item may be in for each step to apply to it. */
const FROM: Record<TicketStep, KotStatus[]> = {
  accepted: ['new'],
  preparing: ['new', 'accepted'],
  ready: ['new', 'accepted', 'preparing'],
  served: ['ready'],
  reopen: ['ready'],
};
const NOTHING: Record<TicketStep, string> = {
  accepted: 'This ticket has already been accepted.',
  preparing: 'This ticket is already being prepared or is ready.',
  ready: 'This ticket is already ready.',
  served: 'Only food that is ready can be served.',
  reopen:
    'Only food that is ready and not yet served can go back to preparing.',
};
export const OPEN_STATUSES: KotStatus[] = ['new', 'accepted', 'preparing'];

/** How far along a set of items is, as one status. */
export function deriveStatus(
  items: readonly { status: KotStatus }[],
): KotStatus {
  const live = items.filter((item) => item.status !== 'cancelled');
  if (live.length === 0) return items.length === 0 ? 'new' : 'cancelled';
  const has = (...statuses: KotStatus[]) =>
    live.some((item) => statuses.includes(item.status));
  const all = (...statuses: KotStatus[]) =>
    live.every((item) => statuses.includes(item.status));
  if (all('served')) return 'served';
  if (all('ready', 'served')) return 'ready';
  if (has('preparing', 'ready', 'served')) return 'preparing';
  if (has('accepted')) return 'accepted';
  return 'new';
}

/**
 * Where an order stands, judged by its kitchen tickets. Food already served
 * does not hold back a later round: the order follows what is still on its way.
 */
export function orderProgress(
  items: readonly { status: KotStatus }[],
): OrderStatus | null {
  const live = items.filter((item) => item.status !== 'cancelled');
  if (live.length === 0) return null;
  const waiting = live.filter((item) => item.status !== 'served');
  if (waiting.length === 0) return 'served';
  if (waiting.every((item) => item.status === 'ready')) return 'ready';
  if (waiting.some((item) => ['preparing', 'ready'].includes(item.status))) {
    return 'preparing';
  }
  return 'confirmed';
}

interface OrderRef {
  id: string;
  outlet_id: string;
}

/**
 * Kitchen tickets: made when an order is sent, numbered for the day, split
 * across stations, and moved on item by item. A ticket's own status always
 * follows from its items.
 */
@Injectable()
export class TicketsService {
  constructor(
    private readonly stations: StationsService,
    private readonly realtime: RealtimeService,
  ) {}

  /** A new ticket with the next number of the outlet's business day. */
  async create(
    trx: Trx,
    actor: AuthContext,
    order: OrderRef,
    kind: 'new' | 'cancel',
    reason: string | null,
  ): Promise<KotRow> {
    const outlet = await trx
      .selectFrom('outlets')
      .select(['timezone', 'business_day_start'])
      .where('id', '=', order.outlet_id)
      .executeTakeFirstOrThrow();
    const day = businessDate(
      new Date(),
      outlet.timezone,
      outlet.business_day_start,
    );
    // The row stays locked until the ticket is saved, so two people sending
    // at the same moment never get the same number.
    const sequence = await trx
      .insertInto('kot_sequences')
      .values({
        tenant_id: actor.tenantId,
        outlet_id: order.outlet_id,
        business_date: day,
        last_seq: 1,
      })
      .onConflict((oc) =>
        oc.columns(['outlet_id', 'business_date']).doUpdateSet({
          last_seq: sql<number>`kot_sequences.last_seq + 1`,
        }),
      )
      .returning('last_seq')
      .executeTakeFirstOrThrow();
    const last = await trx
      .selectFrom('kots')
      .select((eb) => eb.fn.max('number').as('max'))
      .where('order_id', '=', order.id)
      .executeTakeFirst();
    return trx
      .insertInto('kots')
      .values({
        tenant_id: actor.tenantId,
        outlet_id: order.outlet_id,
        order_id: order.id,
        number: (last?.max ?? 0) + 1,
        business_date: day,
        seq: sequence.last_seq,
        kind,
        reason,
        created_by: actor.userId,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
  }

  /** Sends items to the kitchen on one ticket, each to the station that cooks it. */
  async send(
    trx: Trx,
    actor: AuthContext,
    order: OrderRef,
    items: {
      id: string;
      item_id: string;
      name: string;
      detail: string | null;
      note: string | null;
      quantity: number;
    }[],
  ): Promise<KotRow> {
    const kot = await this.create(trx, actor, order, 'new', null);
    const station = await this.stations.stationFor(
      trx,
      actor.tenantId,
      order.outlet_id,
      items.map((item) => item.item_id),
    );
    await trx
      .insertInto('kot_items')
      .values(
        items.map((item, index) => ({
          position: index + 1,
          tenant_id: actor.tenantId,
          kot_id: kot.id,
          order_item_id: item.id,
          name: item.name,
          detail: item.detail,
          note: item.note,
          quantity: item.quantity,
          station_id: station.get(item.item_id)?.id ?? null,
          station_name: station.get(item.item_id)?.name ?? null,
        })),
      )
      .execute();
    this.realtime.announce(actor.tenantId, order.outlet_id, {
      topic: 'kot',
      action: 'created',
      kotId: kot.id,
      orderId: order.id,
      number: kot.seq,
      stationIds: [...new Set([...station.values()].map((s) => s.id))],
    });
    return kot;
  }

  /**
   * Tells the kitchen to stop making something it was sent: a cancellation
   * ticket of its own, and the items struck off the ticket that brought them.
   */
  async takeBack(
    trx: Trx,
    actor: AuthContext,
    order: OrderRef,
    reason: string,
    taken: {
      item: {
        id: string;
        name: string;
        detail: string | null;
        note: string | null;
      };
      quantity: number;
    }[],
  ): Promise<KotRow> {
    const kot = await this.create(trx, actor, order, 'cancel', reason);
    const touched = new Set<string>();
    for (const [index, { item, quantity }] of taken.entries()) {
      const original = await trx
        .selectFrom('kot_items')
        .innerJoin('kots', 'kots.id', 'kot_items.kot_id')
        .selectAll('kot_items')
        .where('kot_items.order_item_id', '=', item.id)
        .where('kots.kind', '=', 'new')
        .where('kots.order_id', '=', order.id)
        .forUpdate()
        .executeTakeFirst();
      await trx
        .insertInto('kot_items')
        .values({
          tenant_id: actor.tenantId,
          kot_id: kot.id,
          order_item_id: item.id,
          name: item.name,
          detail: item.detail,
          note: item.note,
          quantity,
          station_id: original?.station_id ?? null,
          station_name: original?.station_name ?? null,
          was_status: original?.status ?? null,
          position: index + 1,
        })
        .execute();
      if (!original || original.status === 'cancelled') continue;
      const gone = Math.min(
        original.quantity,
        original.cancelled_quantity + quantity,
      );
      const all = gone >= original.quantity;
      await trx
        .updateTable('kot_items')
        .set({
          cancelled_quantity: gone,
          status: all ? 'cancelled' : original.status,
          cancelled_at: all ? new Date() : null,
          cancel_reason: reason,
        })
        .where('id', '=', original.id)
        .execute();
      touched.add(original.kot_id);
    }
    for (const kotId of touched) await this.recompute(trx, kotId);
    this.realtime.announce(actor.tenantId, order.outlet_id, {
      topic: 'kot',
      action: 'cancelled',
      kotId: kot.id,
      orderId: order.id,
      number: kot.seq,
    });
    return kot;
  }

  /**
   * Moves items of one ticket on a step. Returns the items that took it.
   * The ticket is locked first, so when two people tap at the same moment
   * the second finds nothing left to do.
   */
  async advance(
    trx: Trx,
    actor: AuthContext,
    kotId: string,
    step: TicketStep,
    only: { itemIds?: string[]; stationId?: string } = {},
  ): Promise<KotItemRow[]> {
    const kot = await trx
      .selectFrom('kots')
      .selectAll()
      .where('id', '=', kotId)
      .forUpdate()
      .executeTakeFirstOrThrow();
    if (kot.kind !== 'new') {
      throw new ApiException(
        409,
        'KOT_STATUS',
        'A cancellation ticket has nothing to prepare.',
      );
    }
    if (kot.status === 'cancelled') {
      throw new ApiException(
        409,
        'KOT_CANCELLED',
        'This ticket was cancelled.',
      );
    }
    let query = trx
      .selectFrom('kot_items')
      .selectAll()
      .where('kot_id', '=', kotId)
      .where('status', 'in', FROM[step]);
    if (only.itemIds) query = query.where('id', 'in', only.itemIds);
    if (only.stationId) query = query.where('station_id', '=', only.stationId);
    const items = await query.execute();
    if (
      items.length === 0 ||
      (only.itemIds && items.length < new Set(only.itemIds).size)
    ) {
      throw new ApiException(409, 'KOT_STATUS', NOTHING[step]);
    }
    const now = new Date();
    const by = actor.userId;
    const set =
      step === 'accepted'
        ? { status: 'accepted' as const, accepted_at: now, accepted_by: by }
        : step === 'preparing'
          ? {
              status: 'preparing' as const,
              preparing_at: now,
              preparing_by: by,
            }
          : step === 'ready'
            ? { status: 'ready' as const, ready_at: now, ready_by: by }
            : step === 'served'
              ? { status: 'served' as const, served_at: now, served_by: by }
              : {
                  status: 'preparing' as const,
                  ready_at: null,
                  ready_by: null,
                };
    await trx
      .updateTable('kot_items')
      .set(set)
      .where(
        'id',
        'in',
        items.map((item) => item.id),
      )
      .execute();
    await this.recompute(trx, kotId);
    return items;
  }

  /**
   * Brings every ticket of an order to where a person at the counter says
   * the order is. Used when the order is moved on by hand, so a kitchen
   * without a screen never leaves tickets open.
   */
  async follow(
    trx: Trx,
    actor: AuthContext,
    orderId: string,
    status: OrderStatus,
  ): Promise<void> {
    const step: TicketStep | null =
      status === 'preparing'
        ? 'preparing'
        : status === 'ready'
          ? 'ready'
          : status === 'served' || status === 'completed'
            ? 'served'
            : null;
    if (!step) return;
    const kots = await trx
      .selectFrom('kots')
      .select('id')
      .where('order_id', '=', orderId)
      .where('kind', '=', 'new')
      .where('status', '!=', 'cancelled')
      .orderBy('seq')
      .execute();
    const now = new Date();
    for (const kot of kots) {
      if (step === 'served') {
        // Whatever was not marked ready is ready now that it has gone out.
        await trx
          .updateTable('kot_items')
          .set({ status: 'ready', ready_at: now, ready_by: actor.userId })
          .where('kot_id', '=', kot.id)
          .where('status', 'in', OPEN_STATUSES)
          .execute();
      }
      const updated = await trx
        .updateTable('kot_items')
        .set(
          step === 'preparing'
            ? {
                status: 'preparing',
                preparing_at: now,
                preparing_by: actor.userId,
              }
            : step === 'ready'
              ? { status: 'ready', ready_at: now, ready_by: actor.userId }
              : { status: 'served', served_at: now, served_by: actor.userId },
        )
        .where('kot_id', '=', kot.id)
        .where('status', 'in', FROM[step])
        .returning('id')
        .execute();
      if (updated.length > 0 || step === 'served') {
        await this.recompute(trx, kot.id);
      }
    }
  }

  /** Moves the tickets of merged orders to the order they were merged into. */
  async moveToOrder(
    trx: Trx,
    fromOrderIds: string[],
    toOrderId: string,
  ): Promise<void> {
    if (fromOrderIds.length === 0) return;
    const moving = await trx
      .selectFrom('kots')
      .select('id')
      .where('order_id', 'in', fromOrderIds)
      .orderBy('created_at')
      .orderBy('seq')
      .execute();
    if (moving.length === 0) return;
    const last = await trx
      .selectFrom('kots')
      .select((eb) => eb.fn.max('number').as('max'))
      .where('order_id', '=', toOrderId)
      .executeTakeFirst();
    let number = last?.max ?? 0;
    for (const kot of moving) {
      number += 1;
      await trx
        .updateTable('kots')
        .set({ order_id: toOrderId, number })
        .where('id', '=', kot.id)
        .execute();
    }
  }

  /** The statuses of everything the kitchen was asked to make for an order. */
  async itemsOfOrder(
    trx: Trx,
    orderId: string,
  ): Promise<{ status: KotStatus }[]> {
    return trx
      .selectFrom('kot_items')
      .innerJoin('kots', 'kots.id', 'kot_items.kot_id')
      .select('kot_items.status')
      .where('kots.order_id', '=', orderId)
      .where('kots.kind', '=', 'new')
      .execute();
  }

  /** Works out a ticket's status and step times from its items. */
  async recompute(trx: Trx, kotId: string): Promise<KotStatus> {
    const items = await trx
      .selectFrom('kot_items')
      .selectAll()
      .where('kot_id', '=', kotId)
      .execute();
    const status = deriveStatus(items);
    const live = items.filter((item) => item.status !== 'cancelled');
    const first = (
      at: 'accepted_at' | 'preparing_at',
      by: 'accepted_by' | 'preparing_by',
    ) => {
      const reached = live
        .filter((item) => item[at])
        .sort((a, b) => a[at]!.getTime() - b[at]!.getTime())[0];
      return { at: reached?.[at] ?? null, by: reached?.[by] ?? null };
    };
    const last = (
      at: 'ready_at' | 'served_at',
      by: 'ready_by' | 'served_by',
      done: boolean,
    ) => {
      if (!done) return { at: null, by: null };
      const reached = live
        .filter((item) => item[at])
        .sort((a, b) => b[at]!.getTime() - a[at]!.getTime())[0];
      return { at: reached?.[at] ?? null, by: reached?.[by] ?? null };
    };
    const accepted = first('accepted_at', 'accepted_by');
    const preparing = first('preparing_at', 'preparing_by');
    const ready = last(
      'ready_at',
      'ready_by',
      ['ready', 'served'].includes(status),
    );
    const served = last('served_at', 'served_by', status === 'served');
    await trx
      .updateTable('kots')
      .set({
        status,
        accepted_at: accepted.at,
        accepted_by: accepted.by,
        preparing_at: preparing.at,
        preparing_by: preparing.by,
        ready_at: ready.at,
        ready_by: ready.by,
        served_at: served.at,
        served_by: served.by,
        cancelled_at:
          status === 'cancelled'
            ? sql<Date>`coalesce(cancelled_at, now())`
            : null,
      })
      .where('id', '=', kotId)
      .execute();
    return status;
  }

  /**
   * Tickets as the screens show them. With a station, only that station's
   * items are included and the status is that station's part of the ticket.
   */
  async toTickets(
    trx: Trx,
    kots: KotRow[],
    options: { stationId?: string; outletTarget?: number | null } = {},
  ): Promise<KitchenTicket[]> {
    if (kots.length === 0) return [];
    let query = trx
      .selectFrom('kot_items')
      .selectAll()
      .where(
        'kot_id',
        'in',
        kots.map((kot) => kot.id),
      );
    if (options.stationId) {
      query = query.where('station_id', '=', options.stationId);
    }
    const items = await query.orderBy('position').orderBy('id').execute();
    const orders = await trx
      .selectFrom('orders')
      .select([
        'id',
        'seq',
        'order_type',
        'table_name',
        'priority',
        'waiter_id',
        'customer_name',
        'notes',
        'source',
      ])
      .where('id', 'in', [...new Set(kots.map((kot) => kot.order_id))])
      .execute();
    const stations = await trx
      .selectFrom('kitchen_stations')
      .select(['id', 'target_minutes'])
      .where('outlet_id', 'in', [...new Set(kots.map((kot) => kot.outlet_id))])
      .execute();
    const stationTarget = new Map(
      stations.map((s) => [s.id, s.target_minutes]),
    );
    const userIds = new Set<string>();
    for (const kot of kots) {
      for (const id of [
        kot.created_by,
        kot.accepted_by,
        kot.preparing_by,
        kot.ready_by,
        kot.served_by,
      ]) {
        if (id) userIds.add(id);
      }
    }
    for (const item of items) if (item.seen_by) userIds.add(item.seen_by);
    for (const order of orders)
      if (order.waiter_id) userIds.add(order.waiter_id);
    const users =
      userIds.size === 0
        ? []
        : await trx
            .selectFrom('users')
            .select(['id', 'name'])
            .where('id', 'in', [...userIds])
            .execute();
    const name = new Map(users.map((user) => [user.id, user.name]));
    const iso = (value: Date | null) => value?.toISOString() ?? null;
    const step = (at: Date | null, by: string | null) =>
      at ? { at: at.toISOString(), byName: (by && name.get(by)) || '' } : null;
    const outletTarget = options.outletTarget ?? null;

    return kots.map((kot) => {
      const mine = items.filter((item) => item.kot_id === kot.id);
      const order = orders.find((o) => o.id === kot.order_id)!;
      // The strictest target among the stations that have one of their own.
      const own = mine
        .map((item) =>
          item.station_id ? stationTarget.get(item.station_id) : null,
        )
        .filter((value): value is number => typeof value === 'number');
      return {
        id: kot.id,
        outletId: kot.outlet_id,
        number: kot.seq,
        businessDate: kot.business_date,
        kind: kot.kind,
        status: options.stationId ? deriveStatus(mine) : kot.status,
        reason: kot.reason,
        createdAt: kot.created_at.toISOString(),
        createdByName: name.get(kot.created_by) ?? '',
        order: {
          id: order.id,
          number: order.seq,
          orderType: order.order_type,
          source: order.source
            ? (PROVIDER_NAMES[order.source] ?? order.source)
            : null,
          tableName: order.table_name,
          priority: order.priority,
          waiterId: order.waiter_id,
          waiterName: (order.waiter_id && name.get(order.waiter_id)) || null,
          customerName: order.customer_name,
          notes: order.notes,
        },
        items: mine.map((item) => ({
          id: item.id,
          name: item.name,
          detail: item.detail,
          note: item.note,
          quantity: item.quantity,
          cancelledQuantity: item.cancelled_quantity,
          status: item.status,
          station: item.station_name
            ? { id: item.station_id, name: item.station_name }
            : null,
          cancelReason: item.cancel_reason,
          wasStatus: item.was_status,
          seenAt: iso(item.seen_at),
          seenByName: (item.seen_by && name.get(item.seen_by)) || null,
          wasted: item.wasted,
          acceptedAt: iso(item.accepted_at),
          preparingAt: iso(item.preparing_at),
          readyAt: iso(item.ready_at),
          servedAt: iso(item.served_at),
        })),
        targetMinutes: own.length > 0 ? Math.min(...own) : outletTarget || null,
        accepted: step(kot.accepted_at, kot.accepted_by),
        preparing: step(kot.preparing_at, kot.preparing_by),
        ready: step(kot.ready_at, kot.ready_by),
        served: step(kot.served_at, kot.served_by),
        cancelledAt: iso(kot.cancelled_at),
        printCount: kot.print_count,
      };
    });
  }
}
