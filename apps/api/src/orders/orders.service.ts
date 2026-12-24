import { Injectable, Optional } from '@nestjs/common';
import { type Selectable, sql, type Transaction } from 'kysely';
import type { AuthContext } from '../auth/auth.types.js';
import { calculateBill } from '../billing/bill-calc.js';
import {
  type BillConfig,
  BillsService,
  chargeFor,
} from '../billing/bills.service.js';
import {
  type ModifierSnapshot,
  resolveMenuLine,
} from '../billing/menu-line.js';
import { ApiException } from '../common/api-error.js';
import { businessDate } from '../common/business-time.js';
import {
  type Paginated,
  paginated,
  toLimitOffset,
} from '../common/pagination.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import type {
  Database,
  OrderItemsTable,
  OrderStatus,
  OrdersTable,
} from '../database/types.js';
import { orderProgress, TicketsService } from '../kitchen/tickets.service.js';
import { OutletMenuService } from '../menu/outlet-menu.service.js';
import { OutletAccessService } from '../outlets/outlet-access.service.js';
import { RealtimeService } from '../realtime/realtime.service.js';
import type {
  CreateOrderInput,
  Order,
  OrderHistoryQuery,
  OrderItemInput,
  OrderSummary,
  UpdateItemInput,
  UpdateOrderInput,
} from './orders.schemas.js';
import { DeliveryOutboxService } from '../delivery/delivery-outbox.service.js';
import { PROVIDER_NAMES } from '../integrations/providers.js';
import { NotificationsService } from '../notifications/notifications.service.js';

type Trx = Transaction<Database>;
type OrderRow = Selectable<OrdersTable>;
type ItemRow = Selectable<OrderItemsTable>;

/** Statuses in which an order is still being served. */
export const LIVE_STATUSES: OrderStatus[] = [
  'open',
  'confirmed',
  'preparing',
  'ready',
  'served',
];

/** Which status may follow which, when a person moves an order on by hand. */
const NEXT: Record<string, OrderStatus[]> = {
  confirmed: ['preparing', 'ready'],
  preparing: ['ready'],
  ready: ['served', 'completed'],
  served: ['completed'],
};

const STATUS_WORDS: Record<OrderStatus, string> = {
  open: 'open',
  confirmed: 'sent to the kitchen',
  preparing: 'being prepared',
  ready: 'ready',
  served: 'served',
  completed: 'completed',
  cancelled: 'cancelled',
  merged: 'merged into another order',
};

const notFound = () => new ApiException(404, 'NOT_FOUND', 'Order not found.');
const fieldError = (field: string, message: string) =>
  new ApiException(400, 'VALIDATION_FAILED', 'Request validation failed', [
    { field, message },
  ]);
const itemDetail = (item: Pick<ItemRow, 'variant_name' | 'modifiers'>) =>
  [
    item.variant_name,
    (item.modifiers as ModifierSnapshot[]).map((m) => m.name).join(', '),
  ]
    .filter(Boolean)
    .join(' · ') || null;

/**
 * Orders: what guests asked for. An order is taken, sent to the kitchen in
 * rounds, served, and turned into a bill. Nothing sent to the kitchen is ever
 * deleted: it is cancelled with a reason, on a ticket of its own.
 */
@Injectable()
export class OrdersService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly outletAccess: OutletAccessService,
    private readonly outletMenu: OutletMenuService,
    private readonly bills: BillsService,
    private readonly tickets: TicketsService,
    private readonly realtime: RealtimeService,
    @Optional() private readonly notifications?: NotificationsService,
    @Optional() private readonly deliveryOutbox?: DeliveryOutboxService,
  ) {}

  async create(
    actor: AuthContext,
    outletId: string,
    input: CreateOrderInput,
    /** An order sent by a delivery app. The outlet's own choice of what staff may take does not apply to it. */
    fromApp = false,
  ): Promise<Order> {
    await this.outletAccess.assert(actor, outletId);
    const config = await this.bills.config(outletId);
    if (!fromApp && !config.orderTypes.includes(input.orderType)) {
      throw fieldError(
        'orderType',
        `This outlet does not take ${input.orderType.replace('_', '-')} orders.`,
      );
    }
    const lines = await this.resolve(
      actor,
      outletId,
      input.orderType,
      input.items ?? [],
    );
    const id = await this.tenantDb.run(async (trx) => {
      const outlet = await trx
        .selectFrom('outlets')
        .select(['status', 'timezone', 'business_day_start'])
        .where('id', '=', outletId)
        .executeTakeFirstOrThrow();
      if (outlet.status !== 'active') {
        throw new ApiException(
          409,
          'OUTLET_INACTIVE',
          'This outlet is deactivated, so no new orders can be taken here.',
        );
      }
      const head = await this.header(
        trx,
        actor,
        outletId,
        input.orderType,
        input,
      );
      const day = businessDate(
        new Date(),
        outlet.timezone,
        outlet.business_day_start,
      );
      // The next number of the day. The row is locked until the order is
      // saved, so two waiters never get the same number.
      const sequence = await trx
        .insertInto('order_sequences')
        .values({
          tenant_id: actor.tenantId,
          outlet_id: outletId,
          business_date: day,
          last_seq: 1,
        })
        .onConflict((oc) =>
          oc.columns(['outlet_id', 'business_date']).doUpdateSet({
            last_seq: sql<number>`order_sequences.last_seq + 1`,
          }),
        )
        .returning('last_seq')
        .executeTakeFirstOrThrow();
      const order = await trx
        .insertInto('orders')
        .values({
          tenant_id: actor.tenantId,
          outlet_id: outletId,
          business_date: day,
          seq: sequence.last_seq,
          order_type: input.orderType,
          ...head,
          created_by: actor.userId,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await this.event(trx, actor, order.id, 'created', {
        orderType: input.orderType,
        table: head.table_name ?? null,
      });
      if (lines.length > 0) await this.insertItems(trx, actor, order.id, lines);
      return order.id;
    });
    this.realtime.announce(actor.tenantId, outletId, {
      topic: 'order',
      action: 'created',
      orderId: id,
    });
    return this.get(actor, id);
  }

  /** The orders still being served at an outlet: urgent first, then oldest first. */
  async listLive(
    actor: AuthContext,
    outletId: string,
  ): Promise<OrderSummary[]> {
    await this.outletAccess.assert(actor, outletId);
    const config = await this.bills.config(outletId);
    return this.tenantDb.run(async (trx) => {
      const rows = await trx
        .selectFrom('orders')
        .selectAll()
        .where('outlet_id', '=', outletId)
        .where('status', 'in', LIVE_STATUSES)
        .orderBy(sql`case when priority = 'urgent' then 0 else 1 end`)
        .orderBy('created_at')
        .limit(300)
        .execute();
      return this.summaries(trx, rows, config);
    });
  }

  async get(actor: AuthContext, orderId: string): Promise<Order> {
    const header = await this.tenantDb.run((trx) =>
      this.find(trx, actor, orderId),
    );
    const config = await this.bills.config(header.outlet_id);
    return this.tenantDb.run(async (trx) =>
      this.toOrder(trx, await this.find(trx, actor, orderId), config),
    );
  }

  async update(
    actor: AuthContext,
    orderId: string,
    input: UpdateOrderInput,
  ): Promise<Order> {
    return this.change(actor, orderId, async (trx, order) => {
      const head = await this.header(
        trx,
        actor,
        order.outlet_id,
        order.order_type,
        input,
        order,
      );
      if (order.order_type === 'delivery') {
        const after = { ...order, ...head };
        if (
          !after.customer_name ||
          !after.customer_phone ||
          !after.delivery_address
        ) {
          throw fieldError(
            !after.delivery_address
              ? 'deliveryAddress'
              : !after.customer_phone
                ? 'customerPhone'
                : 'customerName',
            'A delivery order needs the name, the mobile number and the address.',
          );
        }
      }
      await trx
        .updateTable('orders')
        .set(head)
        .where('id', '=', orderId)
        .execute();
      if (head.table_id !== undefined && head.table_id !== order.table_id) {
        await this.event(trx, actor, orderId, 'table_assigned', {
          from: order.table_name,
          to: head.table_name ?? null,
        });
      }
      if (
        head.customer_id !== undefined &&
        head.customer_id !== order.customer_id
      ) {
        await this.event(trx, actor, orderId, 'customer_linked', {
          customer: head.customer_name ?? null,
        });
      }
    });
  }

  /** Adds items. They wait on the order until they are sent to the kitchen. */
  async addItems(
    actor: AuthContext,
    orderId: string,
    items: OrderItemInput[],
  ): Promise<Order> {
    const header = await this.tenantDb.run((trx) =>
      this.find(trx, actor, orderId),
    );
    const lines = await this.resolve(
      actor,
      header.outlet_id,
      header.order_type,
      items,
    );
    return this.change(
      actor,
      orderId,
      async (trx) => this.insertItems(trx, actor, orderId, lines),
      { items: true },
    );
  }

  async updateItem(
    actor: AuthContext,
    orderId: string,
    itemId: string,
    input: UpdateItemInput,
  ): Promise<Order> {
    return this.change(
      actor,
      orderId,
      async (trx, order) => {
        const item = await this.item(trx, orderId, itemId);
        if (item.status === 'cancelled') {
          throw new ApiException(
            409,
            'ITEM_CANCELLED',
            'This item was cancelled.',
          );
        }
        if (input.note !== undefined && input.note !== item.note) {
          if (item.kot_id) {
            throw new ApiException(
              409,
              'ITEM_SENT',
              'This item has gone to the kitchen, so its note cannot be changed. Tell the kitchen.',
            );
          }
          await trx
            .updateTable('order_items')
            .set({ note: input.note })
            .where('id', '=', itemId)
            .execute();
        }
        const quantity = input.quantity;
        if (quantity === undefined || quantity === item.quantity) return;
        if (!item.kot_id) {
          await trx
            .updateTable('order_items')
            .set({ quantity })
            .where('id', '=', itemId)
            .execute();
          await this.event(trx, actor, orderId, 'quantity_changed', {
            item: item.name,
            from: item.quantity,
            to: quantity,
          });
          return;
        }
        if (quantity > item.quantity) {
          // The kitchen has the first lot: the extra ones wait for the next ticket.
          const extra = quantity - item.quantity;
          await this.insertItems(trx, actor, orderId, [
            { ...this.snapshot(item), quantity: extra, note: item.note },
          ]);
          return;
        }
        // Fewer of something the kitchen may have made: taken back with a reason.
        this.assertOverride(
          actor,
          'Only a manager or owner can reduce an item that was sent to the kitchen.',
        );
        if (!input.reason) throw fieldError('reason', 'Enter a reason.');
        const fewer = item.quantity - quantity;
        await trx
          .updateTable('order_items')
          .set({ quantity })
          .where('id', '=', itemId)
          .execute();
        await this.cancelTicket(trx, actor, order, input.reason, [
          { item, quantity: fewer },
        ]);
        await this.event(trx, actor, orderId, 'item_cancelled', {
          item: item.name,
          quantity: fewer,
          left: quantity,
          reason: input.reason,
        });
        await this.bills.audit(trx, actor, 'order.item_reduced', {
          orderId,
          outletId: order.outlet_id,
          orderNumber: order.seq,
          item: item.name,
          from: item.quantity,
          to: quantity,
          reason: input.reason,
        });
      },
      { items: true },
    );
  }

  /** Takes an item off. One the kitchen has seen is kept, marked cancelled, with a reason. */
  async removeItem(
    actor: AuthContext,
    orderId: string,
    itemId: string,
    reason: string | undefined,
  ): Promise<Order> {
    return this.change(
      actor,
      orderId,
      async (trx, order) => {
        const item = await this.item(trx, orderId, itemId);
        if (item.status === 'cancelled') return;
        if (!item.kot_id) {
          await trx
            .deleteFrom('order_items')
            .where('id', '=', itemId)
            .execute();
          await this.event(trx, actor, orderId, 'item_removed', {
            item: item.name,
            quantity: item.quantity,
          });
          return;
        }
        this.assertOverride(
          actor,
          'Only a manager or owner can cancel an item that was sent to the kitchen.',
        );
        if (!reason) throw fieldError('reason', 'Enter a reason.');
        await trx
          .updateTable('order_items')
          .set({
            status: 'cancelled',
            cancel_reason: reason,
            cancelled_by: actor.userId,
            cancelled_at: new Date(),
          })
          .where('id', '=', itemId)
          .execute();
        await this.cancelTicket(trx, actor, order, reason, [
          { item, quantity: item.quantity },
        ]);
        await this.event(trx, actor, orderId, 'item_cancelled', {
          item: item.name,
          quantity: item.quantity,
          left: 0,
          reason,
        });
        await this.bills.audit(trx, actor, 'order.item_cancelled', {
          orderId,
          outletId: order.outlet_id,
          orderNumber: order.seq,
          item: item.name,
          quantity: item.quantity,
          reason,
        });
      },
      { items: true },
    );
  }

  /**
   * Sends what is new to the kitchen as one ticket. Items already sent are
   * never sent again.
   */
  async send(actor: AuthContext, orderId: string): Promise<Order> {
    return this.change(actor, orderId, async (trx, order) => {
      const fresh = await trx
        .selectFrom('order_items')
        .selectAll()
        .where('order_id', '=', orderId)
        .where('status', '=', 'active')
        .where('kot_id', 'is', null)
        .orderBy('position')
        .execute();
      if (fresh.length === 0) {
        throw new ApiException(
          409,
          'NOTHING_TO_SEND',
          'There is nothing new to send to the kitchen.',
        );
      }
      const kot = await this.tickets.send(
        trx,
        actor,
        order,
        fresh.map((item) => ({
          id: item.id,
          item_id: item.item_id,
          name: item.name,
          detail: itemDetail(item),
          note: item.note,
          quantity: item.quantity,
        })),
      );
      await trx
        .updateTable('order_items')
        .set({ kot_id: kot.id, sent_at: sql<Date>`now()` })
        .where(
          'id',
          'in',
          fresh.map((item) => item.id),
        )
        .execute();
      // New work for the kitchen: an order that was ready or served is in progress again.
      if (['open', 'ready', 'served'].includes(order.status)) {
        await this.setStatus(trx, actor, order, 'confirmed');
      }
      await this.event(trx, actor, orderId, 'sent_to_kitchen', {
        ticket: kot.seq,
        items: fresh.map((item) => ({
          name: item.name,
          quantity: item.quantity,
        })),
      });
    });
  }

  /** Moves an order on: preparing, ready, served, completed. Only steps that make sense are allowed. */
  async moveTo(
    actor: AuthContext,
    orderId: string,
    status: OrderStatus,
  ): Promise<Order> {
    return this.change(actor, orderId, async (trx, order) => {
      if (order.status === status) return;
      const allowed = NEXT[order.status] ?? [];
      const dineIn = order.order_type === 'dine_in';
      // Food eaten here is served before the order is done. Food taken away
      // may be marked handed over ("served"), or completed straight from ready.
      const ok =
        allowed.includes(status) &&
        !(status === 'completed' && order.status === 'ready' && dineIn);
      if (!ok) {
        throw new ApiException(
          409,
          'STATUS_NOT_ALLOWED',
          `An order that is ${STATUS_WORDS[order.status]} cannot be marked ${STATUS_WORDS[status]}.`,
        );
      }
      if (status === 'completed') await this.assertSettled(trx, order);
      await this.setStatus(trx, actor, order, status);
      // The kitchen's tickets follow, so none is left open behind the order.
      await this.tickets.follow(trx, actor, orderId, status);
    });
  }

  async setPriority(
    actor: AuthContext,
    orderId: string,
    priority: 'normal' | 'urgent',
  ): Promise<Order> {
    return this.change(actor, orderId, async (trx, order) => {
      if (order.priority === priority) return;
      await trx
        .updateTable('orders')
        .set({ priority })
        .where('id', '=', orderId)
        .execute();
      await this.event(trx, actor, orderId, 'priority_changed', {
        from: order.priority,
        to: priority,
      });
    });
  }

  /**
   * Cancels an order. It is kept, with the reason. Before anything went to
   * the kitchen anyone who takes orders may cancel; after that only a manager
   * or owner. An order whose bill holds money goes through a refund instead.
   */
  async cancel(
    actor: AuthContext,
    orderId: string,
    reason: string,
  ): Promise<Order> {
    return this.change(actor, orderId, async (trx, order) => {
      const sent = await trx
        .selectFrom('order_items')
        .selectAll()
        .where('order_id', '=', orderId)
        .where('status', '=', 'active')
        .where('kot_id', 'is not', null)
        .orderBy('position')
        .execute();
      if (sent.length > 0) {
        this.assertOverride(
          actor,
          'Only a manager or owner can cancel an order that was sent to the kitchen.',
        );
      }
      if (order.bill_id) {
        const bill = await trx
          .selectFrom('bills')
          .select([
            'id',
            'status',
            'paid_paise',
            'refunded_paise',
            'invoice_number',
          ])
          .where('id', '=', order.bill_id)
          .forUpdate()
          .executeTakeFirstOrThrow();
        if (bill.paid_paise - bill.refunded_paise > 0) {
          throw new ApiException(
            409,
            'ORDER_PAID',
            'This order has been paid for. Refund the bill first.',
          );
        }
        if (bill.status === 'draft') {
          await trx
            .updateTable('bills')
            .set({
              status: 'cancelled',
              cancelled_at: new Date(),
              cancelled_by: actor.userId,
              cancel_reason: `Order cancelled: ${reason}`.slice(0, 200),
            })
            .where('id', '=', bill.id)
            .execute();
        } else if (bill.status !== 'cancelled') {
          throw new ApiException(
            409,
            'ORDER_BILLED',
            `Bill ${bill.invoice_number ?? ''} has been issued for this order. Cancel the bill first.`,
          );
        }
      }
      if (sent.length > 0) {
        // The kitchen is told to stop: one ticket that takes back everything it was sent.
        await this.cancelTicket(
          trx,
          actor,
          order,
          reason,
          sent.map((item) => ({ item, quantity: item.quantity })),
        );
      }
      await trx
        .updateTable('orders')
        .set({
          status: 'cancelled',
          cancelled_at: new Date(),
          cancelled_by: actor.userId,
          cancel_reason: reason,
        })
        .where('id', '=', orderId)
        .execute();
      await this.event(trx, actor, orderId, 'cancelled', {
        from: order.status,
        reason,
      });
      if (order.source)
        void this.deliveryOutbox?.orderChanged(
          actor.tenantId,
          orderId,
          'cancelled',
        );
      await this.bills.audit(trx, actor, 'order.cancelled', {
        orderId,
        outletId: order.outlet_id,
        orderNumber: order.seq,
        afterKitchen: sent.length > 0,
        reason,
      });
    });
  }

  /**
   * Moves a dine-in order to a free table. A table that already has guests is
   * refused: two parties at one table are merged, not stacked.
   */
  async transfer(
    actor: AuthContext,
    orderId: string,
    tableId: string,
  ): Promise<Order> {
    return this.change(actor, orderId, async (trx, order) => {
      if (order.order_type !== 'dine_in') {
        throw fieldError('tableId', 'Only a dine-in order has a table.');
      }
      if (order.table_id === tableId) return;
      const table = await trx
        .selectFrom('dining_tables')
        .select(['id', 'name', 'status'])
        .where('id', '=', tableId)
        .where('outlet_id', '=', order.outlet_id)
        .forUpdate()
        .executeTakeFirst();
      if (!table)
        throw fieldError('tableId', 'This table is not at this outlet.');
      if (table.status !== 'active') {
        throw fieldError('tableId', `${table.name} is not in use.`);
      }
      const there = await trx
        .selectFrom('orders')
        .select('seq')
        .where('table_id', '=', tableId)
        .where('status', 'in', LIVE_STATUSES)
        .limit(1)
        .executeTakeFirst();
      if (there) {
        throw new ApiException(
          409,
          'TABLE_OCCUPIED',
          `${table.name} has order #${there.seq}. Choose a free table, or merge the two orders.`,
        );
      }
      await trx
        .updateTable('orders')
        .set({ table_id: table.id, table_name: table.name })
        .where('id', '=', orderId)
        .execute();
      if (order.bill_id) {
        // A bill not yet issued shows the new table too.
        await trx
          .updateTable('bills')
          .set({ table_label: table.name })
          .where('id', '=', order.bill_id)
          .where('status', '=', 'draft')
          .execute();
      }
      await this.event(trx, actor, orderId, 'table_transferred', {
        from: order.table_name,
        to: table.name,
      });
    });
  }

  /**
   * Every order of an outlet, old and new, newest first: completed, cancelled
   * and merged ones included. Read only.
   */
  async history(
    actor: AuthContext,
    outletId: string,
    query: OrderHistoryQuery,
  ): Promise<Paginated<OrderSummary>> {
    await this.outletAccess.assert(actor, outletId);
    const config = await this.bills.config(outletId);
    return this.tenantDb.run(async (trx) => {
      let base = trx.selectFrom('orders').where('outlet_id', '=', outletId);
      if (query.from) base = base.where('business_date', '>=', query.from);
      if (query.to) base = base.where('business_date', '<=', query.to);
      if (query.status) base = base.where('status', '=', query.status);
      if (query.orderType)
        base = base.where('order_type', '=', query.orderType);
      if (query.staffId) {
        const staffId = query.staffId;
        base = base.where((eb) =>
          eb.or([
            eb('created_by', '=', staffId),
            eb('waiter_id', '=', staffId),
          ]),
        );
      }
      if (query.q) {
        const text = query.q.replace(/^#/, '');
        const like = `%${text.replace(/[\\%_]/g, '\\$&')}%`;
        const number = /^\d{1,6}$/.test(text) ? Number(text) : null;
        // "#27" means the order with that number and nothing else.
        const numberOnly = query.q.startsWith('#') && number !== null;
        base = base.where((eb) =>
          numberOnly
            ? eb('seq', '=', number)
            : eb.or([
                ...(number !== null ? [eb('seq', '=', number)] : []),
                eb('customer_name', 'ilike', like),
                eb('customer_phone', 'like', like),
                eb('table_name', 'ilike', like),
              ]),
        );
      }
      const { count } = await base
        .select((eb) => eb.fn.countAll<string>().as('count'))
        .executeTakeFirstOrThrow();
      const { limit, offset } = toLimitOffset(query);
      const rows = await base
        .selectAll()
        .orderBy('created_at', query.sort.direction)
        .orderBy('id')
        .limit(limit)
        .offset(offset)
        .execute();
      return paginated(
        await this.summaries(trx, rows, config),
        Number(count),
        query,
      );
    });
  }

  /**
   * Folds other orders into this one: their items move here and they are
   * kept, marked merged. Nothing is sent to the kitchen again. Bills that
   * were only drafts are dropped and made again from the merged order.
   */
  async merge(
    actor: AuthContext,
    targetId: string,
    sourceIds: string[],
  ): Promise<Order> {
    const wanted = [...new Set(sourceIds)].filter((id) => id !== targetId);
    if (wanted.length === 0) {
      throw fieldError(
        'sourceIds',
        'Choose another order to merge into this one.',
      );
    }
    return this.change(
      actor,
      targetId,
      async (trx, target) => {
        const rank = (status: OrderStatus) => LIVE_STATUSES.indexOf(status);
        let least = rank(target.status);
        let guests = target.guests ?? 0;
        // Locked in a fixed order, so two merges cannot wait on each other.
        for (const sourceId of [...wanted].sort()) {
          const source = await trx
            .selectFrom('orders')
            .selectAll()
            .where('id', '=', sourceId)
            .where('outlet_id', '=', target.outlet_id)
            .forUpdate()
            .executeTakeFirst();
          if (!source) {
            throw fieldError(
              'sourceIds',
              'One of these orders is not at this outlet.',
            );
          }
          if (!LIVE_STATUSES.includes(source.status)) {
            throw new ApiException(
              409,
              'ORDER_CLOSED',
              `Order #${source.seq} is ${STATUS_WORDS[source.status]} and cannot be merged.`,
            );
          }
          if (source.order_type !== target.order_type) {
            throw new ApiException(
              409,
              'ORDER_TYPES_DIFFER',
              `Order #${source.seq} is a different kind of order. Each kind has its own menu and prices, so they cannot be merged.`,
            );
          }
          if (source.bill_id) {
            const bill = await trx
              .selectFrom('bills')
              .select(['id', 'status', 'invoice_number'])
              .where('id', '=', source.bill_id)
              .forUpdate()
              .executeTakeFirstOrThrow();
            if (bill.status === 'draft') {
              await trx
                .updateTable('bills')
                .set({
                  status: 'cancelled',
                  cancelled_at: new Date(),
                  cancelled_by: actor.userId,
                  cancel_reason: `Order merged into #${target.seq}`,
                })
                .where('id', '=', bill.id)
                .execute();
            } else if (bill.status !== 'cancelled') {
              throw new ApiException(
                409,
                'ORDER_BILLED',
                `Bill ${bill.invoice_number ?? ''} has been issued for order #${source.seq}, so it cannot be merged.`,
              );
            }
          }
          const moved = await trx
            .selectFrom('order_items')
            .select(['id', 'name', 'quantity', 'status'])
            .where('order_id', '=', source.id)
            .orderBy('position')
            .execute();
          const last = await trx
            .selectFrom('order_items')
            .select((eb) => eb.fn.max('position').as('max'))
            .where('order_id', '=', targetId)
            .executeTakeFirst();
          let position = last?.max ?? 0;
          for (const item of moved) {
            position += 1;
            await trx
              .updateTable('order_items')
              .set({ order_id: targetId, position })
              .where('id', '=', item.id)
              .execute();
          }
          await trx
            .updateTable('orders')
            .set({ status: 'merged', merged_into: targetId })
            .where('id', '=', source.id)
            .execute();
          // The kitchen keeps cooking: its tickets now belong to the merged order.
          await this.tickets.moveToOrder(trx, [source.id], targetId);
          this.announce(actor, { ...source, status: 'merged' });
          const list = moved
            .filter((item) => item.status === 'active')
            .map((item) => ({ name: item.name, quantity: item.quantity }));
          await this.event(trx, actor, source.id, 'merged', {
            into: target.seq,
          });
          await this.event(trx, actor, targetId, 'merged_in', {
            from: source.seq,
            items: list,
          });
          await this.bills.audit(trx, actor, 'order.merged', {
            outletId: target.outlet_id,
            orderNumber: source.seq,
            into: target.seq,
          });
          // An empty order adds nothing to how far along the merged order is.
          if (moved.length > 0) least = Math.min(least, rank(source.status));
          guests += source.guests ?? 0;
        }
        const sent = await trx
          .selectFrom('order_items')
          .select('id')
          .where('order_id', '=', targetId)
          .where('status', '=', 'active')
          .where('kot_id', 'is not', null)
          .limit(1)
          .executeTakeFirst();
        // The merged order is as far along as its least finished part.
        let status = LIVE_STATUSES[least];
        if (status === 'open' && sent) status = 'confirmed';
        await trx
          .updateTable('orders')
          .set({ guests: guests > 0 ? Math.min(guests, 999) : null })
          .where('id', '=', targetId)
          .execute();
        if (status !== target.status) {
          await this.setStatus(trx, actor, target, status);
        }
      },
      { items: true },
    );
  }

  /**
   * Moves some items of an order to a new order, so guests at one table can
   * have separate bills. Part of a quantity can be moved. Nothing is sent to
   * the kitchen again.
   */
  async split(
    actor: AuthContext,
    orderId: string,
    moves: { itemId: string; quantity: number }[],
  ): Promise<Order> {
    let createdId = '';
    await this.change(
      actor,
      orderId,
      async (trx, order) => {
        const items = await trx
          .selectFrom('order_items')
          .selectAll()
          .where('order_id', '=', orderId)
          .where('status', '=', 'active')
          // In the order they were asked for, so the new order lists them the same way.
          .orderBy('position')
          .orderBy('id')
          .forUpdate()
          .execute();
        const asked = new Map<string, number>();
        for (const move of moves) {
          asked.set(move.itemId, (asked.get(move.itemId) ?? 0) + move.quantity);
        }
        let staying = 0;
        for (const item of items) {
          const moving = asked.get(item.id) ?? 0;
          if (moving > item.quantity) {
            throw fieldError(
              'items',
              `Only ${item.quantity} × ${item.name} is on the order.`,
            );
          }
          staying += item.quantity - moving;
        }
        if (
          [...asked.keys()].some((id) => !items.some((item) => item.id === id))
        ) {
          throw fieldError('items', 'One of these items is not on the order.');
        }
        if (staying === 0) {
          throw fieldError(
            'items',
            'Leave at least one item on this order. To move everything, move the order to another table instead.',
          );
        }
        const sequence = await trx
          .insertInto('order_sequences')
          .values({
            tenant_id: actor.tenantId,
            outlet_id: order.outlet_id,
            business_date: order.business_date,
            last_seq: 1,
          })
          .onConflict((oc) =>
            oc.columns(['outlet_id', 'business_date']).doUpdateSet({
              last_seq: sql<number>`order_sequences.last_seq + 1`,
            }),
          )
          .returning('last_seq')
          .executeTakeFirstOrThrow();
        const created = await trx
          .insertInto('orders')
          .values({
            tenant_id: actor.tenantId,
            outlet_id: order.outlet_id,
            business_date: order.business_date,
            seq: sequence.last_seq,
            order_type: order.order_type,
            status: order.status,
            priority: order.priority,
            table_id: order.table_id,
            table_name: order.table_name,
            waiter_id: order.waiter_id,
            customer_id: order.customer_id,
            customer_name: order.customer_name,
            customer_phone: order.customer_phone,
            delivery_address: order.delivery_address,
            delivery_notes: order.delivery_notes,
            split_from: orderId,
            created_by: actor.userId,
          })
          .returning(['id', 'seq'])
          .executeTakeFirstOrThrow();
        createdId = created.id;
        let position = 0;
        const list: { name: string; quantity: number }[] = [];
        for (const item of items) {
          const moving = asked.get(item.id) ?? 0;
          if (moving === 0) continue;
          position += 1;
          list.push({ name: item.name, quantity: moving });
          if (moving === item.quantity) {
            await trx
              .updateTable('order_items')
              .set({ order_id: created.id, position })
              .where('id', '=', item.id)
              .execute();
            continue;
          }
          // Part of a line: the rest stays, and a copy with the same ticket goes.
          await trx
            .updateTable('order_items')
            .set({ quantity: item.quantity - moving })
            .where('id', '=', item.id)
            .execute();
          await trx
            .insertInto('order_items')
            .values({
              tenant_id: actor.tenantId,
              order_id: created.id,
              ...this.snapshot(item),
              quantity: moving,
              note: item.note,
              kot_id: item.kot_id,
              sent_at: item.sent_at,
              position,
              added_by: item.added_by,
            })
            .execute();
        }
        // A new order with only unsent items has not reached the kitchen.
        const anySent = await trx
          .selectFrom('order_items')
          .select('id')
          .where('order_id', '=', created.id)
          .where('kot_id', 'is not', null)
          .limit(1)
          .executeTakeFirst();
        if (!anySent && order.status !== 'open') {
          await trx
            .updateTable('orders')
            .set({ status: 'open' })
            .where('id', '=', created.id)
            .execute();
        }
        await this.event(trx, actor, orderId, 'split', {
          to: created.seq,
          items: list,
        });
        await this.event(trx, actor, created.id, 'split_from', {
          from: order.seq,
          items: list,
        });
        await this.bills.audit(trx, actor, 'order.split', {
          outletId: order.outlet_id,
          orderNumber: order.seq,
          into: created.seq,
        });
      },
      { items: true },
    );
    return this.get(actor, createdId);
  }

  /** What the order screens need to know about an outlet before an order exists. */
  async setup(actor: AuthContext, outletId: string) {
    const waiters = await this.waiters(actor, outletId);
    const config = await this.bills.config(outletId);
    const printer = await this.tenantDb.run((trx) =>
      trx
        .selectFrom('printers')
        .select('paper_width')
        .where('outlet_id', '=', outletId)
        .where('purpose', '=', 'kitchen')
        .where('status', '=', 'active')
        .orderBy('is_default', 'desc')
        .executeTakeFirst(),
    );
    return {
      orderTypes: config.orderTypes,
      waiters,
      kotPrinting: config.kotPrinting,
      kitchenPaper: printer?.paper_width ?? '80mm',
    };
  }

  /** The people who can be put on an order as its waiter: everyone active who works at the outlet. */
  async waiters(
    actor: AuthContext,
    outletId: string,
  ): Promise<{ id: string; name: string }[]> {
    await this.outletAccess.assert(actor, outletId);
    return this.tenantDb.run((trx) =>
      trx
        .selectFrom('users')
        .select(['users.id', 'users.name'])
        .where('users.status', '=', 'active')
        .where('users.role', 'in', ['owner', 'manager', 'cashier', 'waiter'])
        .where((eb) =>
          eb.or([
            eb('users.role', '=', 'owner'),
            eb.exists(
              eb
                .selectFrom('user_outlets')
                .select('user_outlets.user_id')
                .whereRef('user_outlets.user_id', '=', 'users.id')
                .where('user_outlets.outlet_id', '=', outletId),
            ),
          ]),
        )
        .orderBy('users.name')
        .execute(),
    );
  }

  /**
   * Makes the bill of an order, for a person who may bill. Everything on the
   * order must have gone to the kitchen first, so nothing is charged that was
   * never made. Asking again returns the same bill.
   */
  async bill(actor: AuthContext, orderId: string): Promise<Order> {
    return this.change(actor, orderId, async (trx, order, config) => {
      if (order.source) {
        // The customer paid the app, and the app accounts for the GST on it.
        throw new ApiException(
          409,
          'ORDER_PAID_ON_APP',
          `This order was paid on ${PROVIDER_NAMES[order.source] ?? 'the delivery app'}. No bill is made for it here.`,
        );
      }
      const items = await trx
        .selectFrom('order_items')
        .select(['id', 'kot_id'])
        .where('order_id', '=', orderId)
        .where('status', '=', 'active')
        .execute();
      if (items.length === 0) {
        throw new ApiException(
          409,
          'ORDER_EMPTY',
          'Add an item to the order first.',
        );
      }
      if (items.some((item) => !item.kot_id)) {
        throw new ApiException(
          409,
          'ORDER_HAS_UNSENT',
          'Some items have not been sent to the kitchen. Send them, or take them off, before making the bill.',
        );
      }
      const existing = order.bill_id
        ? await trx
            .selectFrom('bills')
            .select(['id', 'status'])
            .where('id', '=', order.bill_id)
            .forUpdate()
            .executeTakeFirst()
        : undefined;
      if (
        existing &&
        existing.status !== 'cancelled' &&
        existing.status !== 'draft'
      ) {
        return;
      }
      const bill = await this.bills.syncFromOrder(
        trx,
        actor,
        order,
        existing?.status === 'draft' ? existing.id : null,
        config,
      );
      if (bill.id !== order.bill_id) {
        await trx
          .updateTable('orders')
          .set({ bill_id: bill.id })
          .where('id', '=', orderId)
          .execute();
        await this.event(trx, actor, orderId, 'billed', {
          totalPaise: bill.total_paise,
        });
      }
    });
  }

  // --- Helpers ---------------------------------------------------------------

  /**
   * Runs a change on an order that is still being served: checks the person
   * may work at its outlet, locks the order so two people cannot change it at
   * once, and with `items` refuses once its bill has been issued.
   */
  async change(
    actor: AuthContext,
    orderId: string,
    work: (trx: Trx, order: OrderRow, config: BillConfig) => Promise<void>,
    options: { items?: boolean } = {},
  ): Promise<Order> {
    const header = await this.tenantDb.run((trx) =>
      this.find(trx, actor, orderId),
    );
    const config = await this.bills.config(header.outlet_id);
    return this.tenantDb.run(async (trx) => {
      const order = await this.lock(trx, orderId);
      this.assertLive(order);
      if (options.items && order.bill_id) {
        const bill = await trx
          .selectFrom('bills')
          .select(['status', 'invoice_number'])
          .where('id', '=', order.bill_id)
          .executeTakeFirstOrThrow();
        if (bill.status !== 'draft' && bill.status !== 'cancelled') {
          throw new ApiException(
            409,
            'ORDER_BILLED',
            `Bill ${bill.invoice_number ?? ''} has been issued for this order, so its items cannot be changed. Start a new order for anything more.`,
          );
        }
      }
      await work(trx, order, config);
      let fresh = await trx
        .selectFrom('orders')
        .selectAll()
        .where('id', '=', orderId)
        .executeTakeFirstOrThrow();
      fresh = await this.followKitchen(trx, actor, fresh);
      this.announce(actor, fresh);
      if (
        options.items &&
        fresh.bill_id &&
        LIVE_STATUSES.includes(fresh.status)
      ) {
        // A bill not yet issued follows the order.
        const bill = await trx
          .selectFrom('bills')
          .select('status')
          .where('id', '=', fresh.bill_id)
          .executeTakeFirstOrThrow();
        if (bill.status === 'draft') {
          await this.bills.syncFromOrder(
            trx,
            actor,
            fresh,
            fresh.bill_id,
            config,
          );
        }
      }
      if (await this.finishIfPaid(trx, actor, fresh)) {
        fresh = await trx
          .selectFrom('orders')
          .selectAll()
          .where('id', '=', orderId)
          .executeTakeFirstOrThrow();
      }
      return this.toOrder(trx, fresh, config);
    });
  }

  /** Tells the outlet's open screens that an order changed. */
  announce(
    actor: AuthContext,
    order: Pick<OrderRow, 'id' | 'outlet_id' | 'status'>,
  ): void {
    this.realtime.announce(actor.tenantId, order.outlet_id, {
      topic: 'order',
      action: 'changed',
      orderId: order.id,
      status: order.status,
    });
  }

  lock(trx: Trx, orderId: string): Promise<OrderRow> {
    return trx
      .selectFrom('orders')
      .selectAll()
      .where('id', '=', orderId)
      .forUpdate()
      .executeTakeFirstOrThrow();
  }

  assertLive(order: OrderRow): void {
    if (!LIVE_STATUSES.includes(order.status)) {
      throw new ApiException(
        409,
        'ORDER_CLOSED',
        `This order is ${STATUS_WORDS[order.status]} and cannot be changed.`,
      );
    }
  }

  mayOverride(actor: AuthContext): boolean {
    return actor.permissions.includes('orders.override');
  }

  assertOverride(actor: AuthContext, message: string): void {
    if (!this.mayOverride(actor)) {
      throw new ApiException(403, 'FORBIDDEN', message);
    }
  }

  /** An order the person may work with: in their restaurant and at an outlet they are assigned to. */
  async find(trx: Trx, actor: AuthContext, orderId: string): Promise<OrderRow> {
    const order = await trx
      .selectFrom('orders')
      .selectAll()
      .where('id', '=', orderId)
      .executeTakeFirst();
    if (!order) throw notFound();
    await this.outletAccess.assertIn(trx, actor, order.outlet_id);
    return order;
  }

  async event(
    trx: Trx,
    actor: AuthContext,
    orderId: string,
    type: string,
    detail: Record<string, unknown>,
  ): Promise<void> {
    await trx
      .insertInto('order_events')
      .values({
        tenant_id: actor.tenantId,
        order_id: orderId,
        type,
        detail: JSON.stringify(detail),
        created_by: actor.userId,
      })
      .execute();
  }

  async setStatus(
    trx: Trx,
    actor: AuthContext,
    order: OrderRow,
    status: OrderStatus,
  ): Promise<void> {
    await trx
      .updateTable('orders')
      .set({
        status,
        completed_at: status === 'completed' ? new Date() : undefined,
      })
      .where('id', '=', order.id)
      .execute();
    // Takeaway and delivery customers are told when the kitchen has the
    // order and when it is ready. Queued for the background; the sender
    // checks the order again, so a change that is rolled back sends nothing.
    if (status === 'confirmed' && order.status === 'open')
      void this.notifications?.orderChanged(
        actor.tenantId,
        order.id,
        'order_confirmation',
      );
    if (status === 'ready')
      void this.notifications?.orderChanged(
        actor.tenantId,
        order.id,
        'order_ready',
      );
    // An order from a delivery app: the app is told too.
    if (order.source)
      void this.deliveryOutbox?.orderChanged(actor.tenantId, order.id, status);
    await this.event(trx, actor, order.id, 'status_changed', {
      from: order.status,
      to: status,
    });
  }

  /** An order that is paid for is done as soon as the food has gone out. */
  async finishIfPaid(
    trx: Trx,
    actor: AuthContext,
    order: OrderRow,
  ): Promise<boolean> {
    const out =
      order.status === 'served' ||
      (order.status === 'ready' && order.order_type !== 'dine_in');
    if (!out || !order.bill_id) return false;
    const bill = await trx
      .selectFrom('bills')
      .select('status')
      .where('id', '=', order.bill_id)
      .executeTakeFirst();
    if (bill?.status !== 'paid') return false;
    await this.setStatus(trx, actor, order, 'completed');
    return true;
  }

  /** An order is done only when nothing is owed on it. */
  private async assertSettled(trx: Trx, order: OrderRow): Promise<void> {
    // An order from a delivery app is paid on the app.
    if (order.source) return;
    const bill = order.bill_id
      ? await trx
          .selectFrom('bills')
          .select(['status'])
          .where('id', '=', order.bill_id)
          .executeTakeFirst()
      : undefined;
    if (bill?.status === 'paid') return;
    const charged = await trx
      .selectFrom('order_items')
      .select((eb) =>
        eb.fn.sum<string>(sql`unit_price_paise * quantity`).as('amount'),
      )
      .where('order_id', '=', order.id)
      .where('status', '=', 'active')
      .executeTakeFirst();
    if (Number(charged?.amount ?? 0) === 0) return;
    throw new ApiException(
      409,
      'ORDER_NOT_PAID',
      'Take the payment before completing this order.',
    );
  }

  /** Tells the kitchen to stop making something it was sent. The first ticket keeps its record. */
  private async cancelTicket(
    trx: Trx,
    actor: AuthContext,
    order: OrderRow,
    reason: string,
    taken: { item: ItemRow; quantity: number }[],
  ): Promise<void> {
    await this.tickets.takeBack(
      trx,
      actor,
      order,
      reason,
      taken.map(({ item, quantity }) => ({
        item: {
          id: item.id,
          name: item.name,
          detail: itemDetail(item),
          note: item.note,
        },
        quantity,
      })),
    );
  }

  /**
   * Brings the order's status in line with its kitchen tickets: preparing
   * once cooking starts, ready when everything on its way is ready, served
   * when it has all gone out.
   */
  async followKitchen(
    trx: Trx,
    actor: AuthContext,
    order: OrderRow,
  ): Promise<OrderRow> {
    if (!['confirmed', 'preparing', 'ready', 'served'].includes(order.status)) {
      return order;
    }
    const progress = orderProgress(
      await this.tickets.itemsOfOrder(trx, order.id),
    );
    if (!progress || progress === order.status) return order;
    await this.setStatus(trx, actor, order, progress);
    return { ...order, status: progress };
  }

  private snapshot(item: ItemRow) {
    return {
      item_id: item.item_id,
      variant_id: item.variant_id,
      name: item.name,
      variant_name: item.variant_name,
      code: item.code,
      food_type: item.food_type,
      hsn_code: item.hsn_code,
      tax_rate_bps: item.tax_rate_bps,
      tax_name: item.tax_name,
      modifiers: JSON.stringify(item.modifiers),
      merge_key: item.merge_key,
      unit_price_paise: item.unit_price_paise,
    };
  }

  /** Checks the items against the outlet's menu and copies their names, prices and GST. */
  private async resolve(
    actor: AuthContext,
    outletId: string,
    orderType: OrderRow['order_type'],
    items: OrderItemInput[],
  ) {
    if (items.length === 0) return [];
    const menu = await this.outletMenu.outletMenu(actor, outletId, orderType);
    return items.map((input) => {
      const line = resolveMenuLine(menu, orderType, input);
      return {
        item_id: line.item.id,
        variant_id: line.variant?.id ?? null,
        name: line.item.name,
        variant_name: line.variant?.name ?? null,
        code: line.item.code,
        food_type: line.item.foodType,
        hsn_code: line.item.hsnCode,
        tax_rate_bps: line.item.tax.rateBps,
        tax_name: line.item.tax.name,
        modifiers: JSON.stringify(line.modifiers),
        merge_key: line.mergeKey,
        unit_price_paise: line.unitPrice,
        quantity: input.quantity ?? 1,
        note: input.note ?? null,
      };
    });
  }

  /** Puts items on an order. The same thing asked for again, and not yet sent, adds to the quantity. */
  private async insertItems(
    trx: Trx,
    actor: AuthContext,
    orderId: string,
    lines: Awaited<ReturnType<OrdersService['resolve']>>,
  ): Promise<void> {
    for (const line of lines) {
      const same = await trx
        .selectFrom('order_items')
        .select(['id', 'quantity'])
        .where('order_id', '=', orderId)
        .where('merge_key', '=', line.merge_key)
        .where('unit_price_paise', '=', line.unit_price_paise)
        .where('status', '=', 'active')
        .where('kot_id', 'is', null)
        .where((eb) =>
          line.note === null
            ? eb('note', 'is', null)
            : eb('note', '=', line.note),
        )
        .executeTakeFirst();
      if (same) {
        if (same.quantity + line.quantity > 999) {
          throw fieldError('quantity', 'Enter 999 or less.');
        }
        await trx
          .updateTable('order_items')
          .set({ quantity: same.quantity + line.quantity })
          .where('id', '=', same.id)
          .execute();
        continue;
      }
      const last = await trx
        .selectFrom('order_items')
        .select((eb) => eb.fn.max('position').as('max'))
        .where('order_id', '=', orderId)
        .executeTakeFirst();
      await trx
        .insertInto('order_items')
        .values({
          tenant_id: actor.tenantId,
          order_id: orderId,
          ...line,
          position: (last?.max ?? 0) + 1,
          added_by: actor.userId,
        })
        .execute();
    }
    await this.event(trx, actor, orderId, 'items_added', {
      items: lines.map((line) => ({
        name: line.name,
        quantity: line.quantity,
      })),
    });
  }

  private async item(
    trx: Trx,
    orderId: string,
    itemId: string,
  ): Promise<ItemRow> {
    const item = await trx
      .selectFrom('order_items')
      .selectAll()
      .where('id', '=', itemId)
      .where('order_id', '=', orderId)
      .forUpdate()
      .executeTakeFirst();
    if (!item) {
      throw new ApiException(
        404,
        'NOT_FOUND',
        'This item is not on the order.',
      );
    }
    return item;
  }

  /**
   * The table, waiter, customer and delivery details of an order, checked:
   * the table and the waiter must belong to the outlet, the customer to the
   * restaurant. Only what was sent is returned, so nothing else is touched.
   */
  private async header(
    trx: Trx,
    actor: AuthContext,
    outletId: string,
    orderType: OrderRow['order_type'],
    input: UpdateOrderInput,
    current?: OrderRow,
  ) {
    const head: {
      table_id?: string | null;
      table_name?: string | null;
      guests?: number | null;
      waiter_id?: string | null;
      customer_id?: string | null;
      customer_name?: string | null;
      customer_phone?: string | null;
      delivery_address?: string | null;
      delivery_notes?: string | null;
      notes?: string | null;
    } = {
      guests: input.guests,
      customer_name: input.customerName,
      customer_phone: input.customerPhone,
      delivery_address: input.deliveryAddress,
      delivery_notes: input.deliveryNotes,
      notes: input.notes,
    };
    if (input.tableId !== undefined) {
      if (input.tableId === null) {
        head.table_id = null;
        head.table_name = null;
      } else {
        if (orderType !== 'dine_in') {
          throw fieldError('tableId', 'Only a dine-in order has a table.');
        }
        const table = await trx
          .selectFrom('dining_tables')
          .select(['id', 'name', 'status'])
          .where('id', '=', input.tableId)
          .where('outlet_id', '=', outletId)
          .executeTakeFirst();
        if (!table) {
          throw fieldError('tableId', 'This table is not at this outlet.');
        }
        if (table.status !== 'active' && table.id !== current?.table_id) {
          throw fieldError('tableId', `${table.name} is not in use.`);
        }
        head.table_id = table.id;
        head.table_name = table.name;
      }
    }
    if (input.waiterId !== undefined) {
      if (input.waiterId !== null) {
        const waiter = await trx
          .selectFrom('users')
          .select(['id', 'role', 'status'])
          .where('id', '=', input.waiterId)
          .executeTakeFirst();
        const assigned =
          waiter &&
          (waiter.role === 'owner' ||
            (await trx
              .selectFrom('user_outlets')
              .select('user_id')
              .where('user_id', '=', waiter.id)
              .where('outlet_id', '=', outletId)
              .executeTakeFirst()));
        if (!waiter || waiter.status !== 'active' || !assigned) {
          throw fieldError(
            'waiterId',
            'This person does not work at this outlet.',
          );
        }
      }
      head.waiter_id = input.waiterId;
    }
    if (input.customerId !== undefined) {
      if (input.customerId === null) {
        head.customer_id = null;
      } else {
        const customer = await trx
          .selectFrom('customers')
          .select(['id', 'name', 'phone', 'address'])
          .where('id', '=', input.customerId)
          .executeTakeFirst();
        if (!customer) throw fieldError('customerId', 'Customer not found.');
        head.customer_id = customer.id;
        // Typed details win; the saved ones fill what was left empty.
        head.customer_name = input.customerName ?? customer.name;
        head.customer_phone = input.customerPhone ?? customer.phone;
        if (
          orderType === 'delivery' &&
          !input.deliveryAddress &&
          customer.address
        ) {
          head.delivery_address = current?.delivery_address ?? customer.address;
        }
      }
    }
    return head;
  }

  /** What the bill would come to before any discount. */
  private estimate(
    items: ItemRow[],
    order: Pick<OrderRow, 'order_type'>,
    config: BillConfig,
  ) {
    const amounts = calculateBill({
      lines: items.map((item) => ({
        id: item.id,
        unitPricePaise: item.unit_price_paise,
        quantity: item.quantity,
        taxRateBps: item.tax_rate_bps,
        discount: null,
        void: item.status === 'cancelled',
      })),
      billDiscount: null,
      serviceChargeBps: config.serviceChargeOrderTypes.includes(
        order.order_type,
      )
        ? config.serviceChargeBps
        : 0,
      pricesIncludeTax: config.pricesIncludeTax,
      chargeTax: config.chargeTax,
      roundToRupee: config.roundToRupee,
      extraCharge: chargeFor(config, order.order_type),
    });
    return {
      grossPaise: amounts.grossPaise,
      serviceChargePaise: amounts.serviceChargePaise,
      chargePaise: amounts.charge.amountPaise,
      taxPaise: amounts.cgstPaise + amounts.sgstPaise,
      roundOffPaise: amounts.roundOffPaise,
      totalPaise: amounts.totalPaise,
    };
  }

  async summaries(
    trx: Trx,
    rows: OrderRow[],
    config: BillConfig,
  ): Promise<OrderSummary[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const items = await trx
      .selectFrom('order_items')
      .selectAll()
      .where('order_id', 'in', ids)
      .execute();
    const people = await this.names(
      trx,
      rows.flatMap((row) => [row.created_by, row.waiter_id]),
    );
    const billIds = rows
      .map((row) => row.bill_id)
      .filter((id): id is string => !!id);
    const bills =
      billIds.length === 0
        ? []
        : await trx
            .selectFrom('bills')
            .select([
              'id',
              'status',
              'invoice_number',
              'total_paise',
              'paid_paise',
            ])
            .where('id', 'in', billIds)
            .execute();
    return rows.map((row) =>
      this.toSummary(
        row,
        items.filter((item) => item.order_id === row.id),
        people,
        bills.find((bill) => bill.id === row.bill_id),
        config,
      ),
    );
  }

  private async names(trx: Trx, ids: (string | null)[]) {
    const wanted = [...new Set(ids.filter((id): id is string => !!id))];
    if (wanted.length === 0) return new Map<string, string>();
    const rows = await trx
      .selectFrom('users')
      .select(['id', 'name'])
      .where('id', 'in', wanted)
      .execute();
    return new Map(rows.map((row) => [row.id, row.name]));
  }

  private toSummary(
    row: OrderRow,
    items: ItemRow[],
    people: Map<string, string>,
    bill:
      | {
          id: string;
          status: string;
          invoice_number: string | null;
          total_paise: number;
          paid_paise: number;
        }
      | undefined,
    config: BillConfig,
  ): OrderSummary {
    const active = items.filter((item) => item.status === 'active');
    return {
      id: row.id,
      outletId: row.outlet_id,
      number: row.seq,
      businessDate: row.business_date,
      orderType: row.order_type,
      source: row.source
        ? {
            key: row.source,
            name: PROVIDER_NAMES[row.source] ?? row.source,
            ref: row.external_ref ?? '',
          }
        : null,
      status: row.status,
      priority: row.priority,
      table:
        row.table_id && row.table_name
          ? { id: row.table_id, name: row.table_name }
          : null,
      guests: row.guests,
      waiter: row.waiter_id
        ? { id: row.waiter_id, name: people.get(row.waiter_id) ?? '' }
        : null,
      customerId: row.customer_id,
      customerName: row.customer_name,
      customerPhone: row.customer_phone,
      itemCount: active.reduce((sum, item) => sum + item.quantity, 0),
      unsentCount: active
        .filter((item) => !item.kot_id)
        .reduce((sum, item) => sum + item.quantity, 0),
      totalPaise: this.estimate(items, row, config).totalPaise,
      bill: bill
        ? {
            id: bill.id,
            status: bill.status,
            invoiceNumber: bill.invoice_number,
            totalPaise: bill.total_paise,
            duePaise: bill.total_paise - bill.paid_paise,
          }
        : null,
      createdAt: row.created_at.toISOString(),
      createdByName: people.get(row.created_by) ?? '',
    };
  }

  async toOrder(trx: Trx, row: OrderRow, config: BillConfig): Promise<Order> {
    const items = await trx
      .selectFrom('order_items')
      .selectAll()
      .where('order_id', '=', row.id)
      .orderBy('position')
      .execute();
    const kots = await trx
      .selectFrom('kots')
      .selectAll()
      .where('order_id', '=', row.id)
      .orderBy('number')
      .execute();
    const kotItems =
      kots.length === 0
        ? []
        : await trx
            .selectFrom('kot_items')
            .selectAll()
            .where(
              'kot_id',
              'in',
              kots.map((kot) => kot.id),
            )
            .orderBy('position')
            .orderBy('id')
            .execute();
    const events = await trx
      .selectFrom('order_events')
      .selectAll()
      .where('order_id', '=', row.id)
      .orderBy('created_at')
      .execute();
    const people = await this.names(trx, [
      row.created_by,
      row.waiter_id,
      row.cancelled_by,
      ...kots.map((kot) => kot.created_by),
      ...events.map((event) => event.created_by),
    ]);
    const bill = row.bill_id
      ? await trx
          .selectFrom('bills')
          .select([
            'id',
            'status',
            'invoice_number',
            'total_paise',
            'paid_paise',
          ])
          .where('id', '=', row.bill_id)
          .executeTakeFirst()
      : undefined;
    const linked = async (id: string | null) => {
      if (!id) return null;
      const other = await trx
        .selectFrom('orders')
        .select(['id', 'seq'])
        .where('id', '=', id)
        .executeTakeFirst();
      return other ? { id: other.id, number: other.seq } : null;
    };
    const kotNumber = new Map(kots.map((kot) => [kot.id, kot.number]));
    return {
      ...this.toSummary(row, items, people, bill, config),
      deliveryAddress: row.delivery_address,
      deliveryNotes: row.delivery_notes,
      notes: row.notes,
      items: items.map((item) => ({
        id: item.id,
        itemId: item.item_id,
        variantId: item.variant_id,
        name: item.name,
        variantName: item.variant_name,
        foodType: item.food_type,
        modifiers: (item.modifiers as ModifierSnapshot[]).map((m) => ({
          groupName: m.groupName,
          name: m.name,
          pricePaise: m.pricePaise,
        })),
        unitPricePaise: item.unit_price_paise,
        quantity: item.quantity,
        note: item.note,
        status: item.status,
        cancelReason: item.cancel_reason,
        sent: item.kot_id !== null,
        kotNumber: item.kot_id ? (kotNumber.get(item.kot_id) ?? null) : null,
        amountPaise:
          item.status === 'active' ? item.unit_price_paise * item.quantity : 0,
      })),
      kots: kots.map((kot) => ({
        id: kot.id,
        number: kot.number,
        dayNumber: kot.seq,
        kind: kot.kind,
        status: kot.status,
        printCount: kot.print_count,
        reason: kot.reason,
        createdAt: kot.created_at.toISOString(),
        createdByName: people.get(kot.created_by) ?? '',
        items: kotItems
          .filter((item) => item.kot_id === kot.id)
          .map((item) => ({
            id: item.id,
            name: item.name,
            detail: item.detail,
            note: item.note,
            quantity: item.quantity,
            cancelledQuantity: item.cancelled_quantity,
            status: item.status,
            station: item.station_name,
          })),
      })),
      amounts: this.estimate(items, row, config),
      mergedInto: await linked(row.merged_into),
      splitFrom: await linked(row.split_from),
      cancelReason: row.cancel_reason,
      cancelledAt: row.cancelled_at?.toISOString() ?? null,
      cancelledByName: row.cancelled_by
        ? (people.get(row.cancelled_by) ?? null)
        : null,
      events: events.map((event) => ({
        type: event.type,
        at: event.created_at.toISOString(),
        byName: people.get(event.created_by) ?? '',
        detail: event.detail as Record<string, unknown>,
      })),
    };
  }
}
