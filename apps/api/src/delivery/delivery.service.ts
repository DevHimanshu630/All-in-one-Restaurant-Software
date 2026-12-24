import { randomInt } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types.js';
import { permissionsFor } from '../auth/permissions.js';
import { ApiException } from '../common/api-error.js';
import { PlatformDbService } from '../database/platform-db.service.js';
import { TenantContext } from '../database/tenant-context.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import {
  type Credentials,
  CredentialsService,
} from '../integrations/credentials.service.js';
import {
  IntegrationMessagesService,
  PermanentFailure,
} from '../integrations/messages.service.js';
import { OutletAccessService } from '../outlets/outlet-access.service.js';
import { OrdersService } from '../orders/orders.service.js';
import { RealtimeService } from '../realtime/realtime.service.js';
import type { PlatformStatus } from './delivery-outbox.service.js';
import {
  DELIVERY_PLATFORMS,
  DemoDeliveryPlatform,
  type DeliveryPlatform,
  type ExternalItem,
  type ExternalOrder,
  type PlatformEvent,
} from './platforms.js';

export type DeliveryResult =
  | 'created'
  | 'updated'
  | 'cancelled'
  | 'duplicate'
  | 'unknown'
  | 'bad_signature';

type StoredItem = ExternalItem & { matched: boolean };

export interface DeliveryOrderView {
  id: string;
  platform: string;
  platformName: string;
  platformOrderId: string;
  status: 'received' | 'cancelled';
  orderId: string | null;
  orderNumber: number | null;
  customerName: string | null;
  items: StoredItem[];
  amounts: ExternalOrder['amounts'];
  needsAttention: boolean;
  attentionNote: string | null;
  cancelReason: string | null;
  createdAt: string;
}

export interface ItemLinkView {
  id: string;
  platform: string;
  platformName: string;
  platformItemId: string;
  name: string;
  itemId: string | null;
  itemName: string | null;
}

const rank: Record<string, number> = {
  open: 0,
  confirmed: 1,
  preparing: 2,
  ready: 3,
  served: 4,
  completed: 5,
};
const reached: Record<PlatformStatus, number> = {
  accepted: 1,
  ready: 3,
  cancelled: 99,
};
/** The reason in plain words: for a refused value, what was wrong with it. */
const messageOf = (error: unknown) =>
  error instanceof ApiException && error.details?.[0]
    ? error.details[0].message
    : error instanceof Error
      ? error.message
      : String(error);

/**
 * Orders from delivery apps. Whatever the app, an order comes in as the one
 * internal shape (`ExternalOrder`), becomes a normal delivery order that the
 * kitchen cooks like any other, and is kept in step with the app.
 *
 * Decided: orders are accepted at once and go straight to the kitchen (apps
 * penalise slow acceptance). The app's prices and totals are stored as they
 * came. The customer pays the app, so no bill is made here.
 */
@Injectable()
export class DeliveryService implements OnModuleInit {
  private readonly logger = new Logger(DeliveryService.name);
  private readonly byKey = new Map<string, DeliveryPlatform>();

  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly platformDb: PlatformDbService,
    private readonly credentials: CredentialsService,
    private readonly messages: IntegrationMessagesService,
    private readonly orders: OrdersService,
    private readonly outletAccess: OutletAccessService,
    private readonly realtime: RealtimeService,
    @Inject(DELIVERY_PLATFORMS) platforms: DeliveryPlatform[],
  ) {
    for (const platform of platforms) this.byKey.set(platform.key, platform);
  }

  onModuleInit(): void {
    for (const platform of this.byKey.values()) {
      // How "this order moved on" reaches each app. The queue calls this, and
      // calls it again later when it fails.
      this.messages.register(
        platform.key,
        'delivery.status',
        async (message) => {
          const { orderId, platformOrderId, status } = message.payload as {
            orderId: string;
            platformOrderId: string;
            status: PlatformStatus;
          };
          const order = await this.platformDb.db
            .selectFrom('orders')
            .select(['status', 'outlet_id'])
            .where('id', '=', orderId)
            .where('tenant_id', '=', message.tenantId)
            .executeTakeFirst();
          // The change was undone before it was saved: there is nothing to tell.
          const happened =
            order &&
            (status === 'cancelled'
              ? order.status === 'cancelled'
              : (rank[order.status] ?? -1) >= reached[status]);
          if (!happened)
            throw new PermanentFailure(
              'The order did not reach this status, so the app was not told.',
            );
          const credentials = await this.credentials.use(
            message.tenantId,
            platform.key,
            order.outlet_id,
          );
          if (!credentials)
            throw new PermanentFailure(
              `The keys for ${platform.name} are missing or switched off.`,
            );
          await platform.sendStatus(credentials, {
            platformOrderId,
            status,
            key: message.idempotencyKey ?? message.id,
          });
          return `${platform.name} was told that order ${platformOrderId} is ${status}`;
        },
      );
    }
  }

  // ---------------------------------------------------------------- messages from an app

  /**
   * A message from a delivery app. It is believed only after it passes the
   * app's own check with the keys of the outlet it names.
   */
  async webhook(
    platformKey: string,
    rawBody: string,
    signature: string | undefined,
  ): Promise<DeliveryResult> {
    const platform = this.byKey.get(platformKey);
    if (!platform)
      throw new ApiException(404, 'NOT_FOUND', 'Unknown delivery app.');
    const restaurantId = platform.peek(rawBody);
    const found = restaurantId
      ? await this.credentials.findBySetting(
          platform.key,
          platform.restaurantIdSetting,
          restaurantId,
        )
      : undefined;
    if (!found) {
      this.logger.warn(
        `A ${platform.name} message for a restaurant we do not know was ignored.`,
      );
      return 'unknown';
    }
    const { tenantId } = found;
    const outletId = found.outletId ?? (await this.firstOutlet(tenantId));
    const event = platform.read(rawBody, signature, found);
    if (!event || !outletId) {
      this.logger.warn(
        `A ${platform.name} message that failed its check was rejected (restaurant ${tenantId}).`,
      );
      await this.messages.received({
        tenantId,
        outletId,
        provider: platform.key,
        kind: 'delivery.message',
        status: 'failed',
        summary: `A message from ${platform.name} that failed its check was rejected`,
        error: 'The signature did not match. Nothing was changed.',
      });
      return 'bad_signature';
    }
    const actor = await this.owner(tenantId);
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      // Kept as nothing; the event was readable to the adapter, which is what matters.
    }
    try {
      const result = await TenantContext.run(tenantId, () =>
        this.handle(platform, tenantId, outletId, actor, event, payload),
      );
      await this.messages.received({
        tenantId,
        outletId,
        provider: platform.key,
        kind: event.type,
        status: result === 'duplicate' ? 'ignored' : 'succeeded',
        summary:
          result === 'duplicate'
            ? `Order ${event.order.platformOrderId} received again, nothing changed`
            : `Order ${event.order.platformOrderId} ${result === 'created' ? 'received' : result}`,
        payload: { eventId: event.id },
      });
      return result;
    } catch (error) {
      this.logger.error(
        `A ${platform.name} order could not be handled`,
        error instanceof Error ? error.stack : String(error),
      );
      await this.messages.received({
        tenantId,
        outletId,
        provider: platform.key,
        kind: event.type,
        status: 'failed',
        summary: `Order ${event.order.platformOrderId} could not be handled`,
        error,
        payload: { eventId: event.id },
      });
      throw error;
    }
  }

  private async firstOutlet(tenantId: string): Promise<string | undefined> {
    const outlet = await this.platformDb.db
      .selectFrom('outlets')
      .select('id')
      .where('tenant_id', '=', tenantId)
      .where('status', '=', 'active')
      .orderBy('created_at')
      .executeTakeFirst();
    return outlet?.id;
  }

  /** What an app does is written down in the name of the restaurant's owner. */
  private async owner(tenantId: string): Promise<AuthContext> {
    const user = await this.platformDb.db
      .selectFrom('users')
      .select('id')
      .where('tenant_id', '=', tenantId)
      .where('role', '=', 'owner')
      .orderBy('created_at')
      .executeTakeFirstOrThrow();
    return {
      userId: user.id,
      tenantId,
      sessionId: '',
      role: 'owner',
      permissions: permissionsFor('owner'),
      mustChangePassword: false,
    };
  }

  private async handle(
    platform: DeliveryPlatform,
    tenantId: string,
    outletId: string,
    actor: AuthContext,
    event: PlatformEvent,
    payload: Record<string, unknown>,
  ): Promise<DeliveryResult> {
    const raw = JSON.stringify(payload);
    const incoming = event.order;
    // The message is written down first. The same one again stops here.
    const first = await this.tenantDb.run(async (trx) => {
      const seen = await trx
        .insertInto('external_order_events')
        .values({
          tenant_id: tenantId,
          platform: platform.key,
          event_id: event.id,
          type: event.type,
          result: 'received',
          payload: raw,
        })
        .onConflict((oc) =>
          oc.columns(['tenant_id', 'platform', 'event_id']).doNothing(),
        )
        .returning('id')
        .executeTakeFirst();
      if (!seen) return undefined;
      const existing = await trx
        .selectFrom('external_orders')
        .selectAll()
        .where('platform', '=', platform.key)
        .where('platform_order_id', '=', incoming.platformOrderId)
        .forUpdate()
        .executeTakeFirst();
      if (event.type !== 'order.placed' || existing)
        return { eventId: seen.id, existing, madeId: undefined };
      const made = await trx
        .insertInto('external_orders')
        .values({
          tenant_id: tenantId,
          outlet_id: outletId,
          platform: platform.key,
          platform_order_id: incoming.platformOrderId,
          customer_name: incoming.customerName,
          items: JSON.stringify(incoming.items),
          subtotal_paise: incoming.amounts.subtotalPaise,
          discount_paise: incoming.amounts.discountPaise,
          tax_paise: incoming.amounts.taxPaise,
          charges_paise: incoming.amounts.chargesPaise,
          total_paise: incoming.amounts.totalPaise,
          payload: raw,
        })
        .onConflict((oc) =>
          oc
            .columns(['tenant_id', 'platform', 'platform_order_id'])
            .doNothing(),
        )
        .returning('id')
        .executeTakeFirst();
      return { eventId: seen.id, existing: undefined, madeId: made?.id };
    });
    if (!first) return 'duplicate';
    const finish = async (
      result: DeliveryResult,
      externalId?: string,
    ): Promise<DeliveryResult> => {
      await this.tenantDb.run((trx) =>
        trx
          .updateTable('external_order_events')
          .set({ result, external_order_id: externalId ?? null })
          .where('id', '=', first.eventId)
          .execute(),
      );
      return result;
    };

    if (event.type === 'order.placed') {
      // The same order under a new message id: it is here already.
      if (!first.madeId) return finish('duplicate', first.existing?.id);
      await this.place(
        platform,
        tenantId,
        outletId,
        actor,
        first.madeId,
        incoming,
      );
      return finish('created', first.madeId);
    }

    const known = first.existing;
    if (!known) return finish('unknown');
    if (event.type === 'order.cancelled') {
      if (known.status === 'cancelled') return finish('duplicate', known.id);
      const reason = event.reason ?? 'No reason given';
      // Marked first, so our own cancellation below is not sent back to the app.
      await this.tenantDb.run((trx) =>
        trx
          .updateTable('external_orders')
          .set({
            status: 'cancelled',
            cancel_reason: reason,
            needs_attention: true,
            attention_note: `Cancelled on ${platform.name}: ${reason}. Stop preparing it.`,
            payload: raw,
          })
          .where('id', '=', known.id)
          .execute(),
      );
      let number: number | null = null;
      if (known.order_id) {
        try {
          const order = await this.orders.cancel(
            actor,
            known.order_id,
            `Cancelled on ${platform.name}: ${reason}`.slice(0, 200),
          );
          number = order.number;
        } catch (error) {
          // Already finished or cancelled here: the note still tells staff.
          this.logger.warn(
            `Order ${known.order_id} could not be cancelled after ${platform.name} cancelled it: ${messageOf(error)}`,
          );
        }
      }
      this.realtime.announce(tenantId, known.outlet_id, {
        topic: 'order',
        action: 'cancelled_on_app',
        orderId: known.order_id ?? undefined,
        orderNumber: number ?? undefined,
        sourceName: platform.name,
      });
      return finish('cancelled', known.id);
    }

    // A change. What the app says now is stored; the kitchen's items are not
    // touched by a machine: staff are told to look.
    await this.tenantDb.run((trx) =>
      trx
        .updateTable('external_orders')
        .set({
          customer_name: incoming.customerName,
          items: JSON.stringify(
            incoming.items.map((item) => ({ ...item, matched: false })),
          ),
          subtotal_paise: incoming.amounts.subtotalPaise,
          discount_paise: incoming.amounts.discountPaise,
          tax_paise: incoming.amounts.taxPaise,
          charges_paise: incoming.amounts.chargesPaise,
          total_paise: incoming.amounts.totalPaise,
          needs_attention: true,
          attention_note: `${platform.name} changed this order. Check it against what the kitchen has.`,
          payload: raw,
        })
        .where('id', '=', known.id)
        .execute(),
    );
    this.realtime.announce(tenantId, known.outlet_id, {
      topic: 'order',
      action: 'changed_on_app',
      orderId: known.order_id ?? undefined,
      sourceName: platform.name,
    });
    return finish('updated', known.id);
  }

  /** Turns a received order into an order of ours and sends it to the kitchen. */
  private async place(
    platform: DeliveryPlatform,
    tenantId: string,
    outletId: string,
    actor: AuthContext,
    externalId: string,
    incoming: ExternalOrder,
  ): Promise<void> {
    const stored = await this.match(tenantId, platform, incoming.items);
    const matched = stored.filter((item) => item.itemId);
    const missing = stored.filter((item) => !item.itemId);
    const notes = (lost: typeof stored) =>
      [
        lost.length > 0
          ? `NOT ON THE MENU: ${lost.map((i) => `${i.quantity} × ${i.name}`).join(', ')}`
          : null,
        incoming.note,
      ]
        .filter(Boolean)
        .join(' · ')
        .slice(0, 500) || undefined;
    const base = {
      orderType: 'delivery' as const,
      customerName: incoming.customerName ?? `${platform.name} customer`,
      deliveryAddress:
        incoming.deliveryAddress ?? `As shown on ${platform.name}`,
    };
    let orderId: string | undefined;
    let trouble: string | null = null;
    let placed = matched;
    try {
      try {
        const order = await this.orders.create(
          actor,
          outletId,
          {
            ...base,
            notes: notes(missing),
            items: matched.map((item) => ({
              itemId: item.itemId!,
              quantity: item.quantity,
              note: item.note ?? undefined,
            })),
          },
          true,
        );
        orderId = order.id;
      } catch (error) {
        if (matched.length === 0) throw error;
        // An item could not be put on the order as it is (not sold at this
        // outlet, or it needs a size). The order is still received: every
        // item goes into the note for staff to enter.
        placed = [];
        const order = await this.orders.create(
          actor,
          outletId,
          {
            ...base,
            notes: notes(stored),
            items: [],
          },
          true,
        );
        orderId = order.id;
        trouble = `The items could not be added automatically (${messageOf(error)}). Add them to the order by hand.`;
      }
      await this.tenantDb.run((trx) =>
        trx
          .updateTable('orders')
          .set({ source: platform.key, external_ref: incoming.platformOrderId })
          .where('id', '=', orderId!)
          .execute(),
      );
      if (placed.length > 0) await this.orders.send(actor, orderId);
    } catch (error) {
      trouble = `This order could not be made into an order here (${messageOf(error)}). Enter it by hand.`;
      this.logger.error(
        `A ${platform.name} order could not be placed`,
        error instanceof Error ? error.stack : String(error),
      );
    }
    const unmatched = placed.length === 0 ? stored.length : missing.length;
    const note =
      trouble ??
      (unmatched > 0
        ? `${unmatched === 1 ? 'One item is' : `${unmatched} items are`} not matched to your menu. See the order note, and match the items under Connections.`
        : null);
    await this.tenantDb.run((trx) =>
      trx
        .updateTable('external_orders')
        .set({
          order_id: orderId ?? null,
          items: JSON.stringify(
            stored.map(({ itemId, ...item }) => ({
              ...item,
              matched: Boolean(itemId) && placed.length > 0,
            })),
          ),
          needs_attention: note !== null,
          attention_note: note,
        })
        .where('id', '=', externalId)
        .execute(),
    );
    if (orderId)
      this.realtime.announce(tenantId, outletId, {
        topic: 'order',
        action: 'received_from_app',
        orderId,
        sourceName: platform.name,
      });
  }

  /**
   * Finds our menu item for each item of the app: by a match saved earlier,
   * else by the same name. What cannot be found is remembered, so a person
   * can match it once and for all.
   */
  private async match(
    tenantId: string,
    platform: DeliveryPlatform,
    items: ExternalItem[],
  ): Promise<(ExternalItem & { itemId: string | null })[]> {
    if (items.length === 0) return [];
    return this.tenantDb.withTenant(tenantId, async (trx) => {
      const links = await trx
        .selectFrom('external_item_links')
        .select(['platform_item_id', 'item_id'])
        .where('platform', '=', platform.key)
        .where(
          'platform_item_id',
          'in',
          items.map((item) => item.platformItemId),
        )
        .execute();
      const menu = await trx
        .selectFrom('menu_items')
        .select(['id', 'name'])
        .where('status', '=', 'active')
        .execute();
      const byName = new Map(
        menu.map((item) => [item.name.trim().toLowerCase(), item.id]),
      );
      const live = new Set(menu.map((item) => item.id));
      const out: (ExternalItem & { itemId: string | null })[] = [];
      for (const item of items) {
        const link = links.find(
          (l) => l.platform_item_id === item.platformItemId,
        );
        const itemId =
          (link?.item_id && live.has(link.item_id) ? link.item_id : null) ??
          byName.get(item.name.trim().toLowerCase()) ??
          null;
        if (!link && item.platformItemId)
          await trx
            .insertInto('external_item_links')
            .values({
              tenant_id: tenantId,
              platform: platform.key,
              platform_item_id: item.platformItemId,
              name: item.name,
              // A match by name is saved, so renaming the item later does not break it.
              item_id: itemId,
            })
            .onConflict((oc) =>
              oc
                .columns(['tenant_id', 'platform', 'platform_item_id'])
                .doNothing(),
            )
            .execute();
        out.push({ ...item, itemId });
      }
      return out;
    });
  }

  // ---------------------------------------------------------------- for staff

  private view(
    row: {
      id: string;
      platform: string;
      platform_order_id: string;
      status: 'received' | 'cancelled';
      order_id: string | null;
      customer_name: string | null;
      items: unknown;
      subtotal_paise: number;
      discount_paise: number;
      tax_paise: number;
      charges_paise: number;
      total_paise: number;
      needs_attention: boolean;
      attention_note: string | null;
      cancel_reason: string | null;
      created_at: Date;
    },
    orderNumber: number | null,
  ): DeliveryOrderView {
    return {
      id: row.id,
      platform: row.platform,
      platformName: this.byKey.get(row.platform)?.name ?? row.platform,
      platformOrderId: row.platform_order_id,
      status: row.status,
      orderId: row.order_id,
      orderNumber,
      customerName: row.customer_name,
      items: row.items as StoredItem[],
      amounts: {
        subtotalPaise: row.subtotal_paise,
        discountPaise: row.discount_paise,
        taxPaise: row.tax_paise,
        chargesPaise: row.charges_paise,
        totalPaise: row.total_paise,
      },
      needsAttention: row.needs_attention,
      attentionNote: row.attention_note,
      cancelReason: row.cancel_reason,
      createdAt: row.created_at.toISOString(),
    };
  }

  /** The latest orders from delivery apps at an outlet, or only those that need a look. */
  async list(
    actor: AuthContext,
    outletId: string,
    onlyAttention: boolean,
  ): Promise<DeliveryOrderView[]> {
    await this.outletAccess.assert(actor, outletId);
    return this.tenantDb.run(async (trx) => {
      let query = trx
        .selectFrom('external_orders')
        .leftJoin('orders', 'orders.id', 'external_orders.order_id')
        .selectAll('external_orders')
        .select('orders.seq as order_seq')
        .where('external_orders.outlet_id', '=', outletId);
      if (onlyAttention)
        query = query.where('external_orders.needs_attention', '=', true);
      const rows = await query
        .orderBy('external_orders.created_at', 'desc')
        .limit(50)
        .execute();
      return rows.map((row) => this.view(row, row.order_seq));
    });
  }

  /** What the app sent for one of our orders: its items, prices and totals as received. */
  async forOrder(
    actor: AuthContext,
    orderId: string,
  ): Promise<DeliveryOrderView | null> {
    return this.tenantDb.run(async (trx) => {
      const order = await this.orders.find(trx, actor, orderId);
      const row = await trx
        .selectFrom('external_orders')
        .selectAll()
        .where('order_id', '=', orderId)
        .executeTakeFirst();
      return row ? this.view(row, order.seq) : null;
    });
  }

  /** Staff have looked at it. */
  async seen(actor: AuthContext, id: string): Promise<DeliveryOrderView> {
    const row = await this.tenantDb.run((trx) =>
      trx
        .selectFrom('external_orders')
        .select(['id', 'outlet_id'])
        .where('id', '=', id)
        .executeTakeFirst(),
    );
    if (!row)
      throw new ApiException(404, 'NOT_FOUND', 'This order was not found.');
    await this.outletAccess.assert(actor, row.outlet_id);
    return this.tenantDb.run(async (trx) => {
      const fresh = await trx
        .updateTable('external_orders')
        .set({ needs_attention: false })
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      return this.view(fresh, null);
    });
  }

  async links(): Promise<ItemLinkView[]> {
    const rows = await this.tenantDb.run((trx) =>
      trx
        .selectFrom('external_item_links')
        .leftJoin('menu_items', 'menu_items.id', 'external_item_links.item_id')
        .select([
          'external_item_links.id',
          'external_item_links.platform',
          'external_item_links.platform_item_id',
          'external_item_links.name',
          'external_item_links.item_id',
          'menu_items.name as item_name',
        ])
        // Unmatched first: they are the ones that need a person.
        .orderBy((eb) =>
          eb
            .case()
            .when('external_item_links.item_id', 'is', null)
            .then(0)
            .else(1)
            .end(),
        )
        .orderBy('external_item_links.name')
        .limit(500)
        .execute(),
    );
    return rows.map((row) => ({
      id: row.id,
      platform: row.platform,
      platformName: this.byKey.get(row.platform)?.name ?? row.platform,
      platformItemId: row.platform_item_id,
      name: row.name,
      itemId: row.item_id,
      itemName: row.item_name,
    }));
  }

  /** Says which menu item an item of the app is. From the next order on it is added by itself. */
  async link(id: string, itemId: string | null): Promise<ItemLinkView> {
    await this.tenantDb.run(async (trx) => {
      if (itemId) {
        const item = await trx
          .selectFrom('menu_items')
          .select('id')
          .where('id', '=', itemId)
          .where('status', '=', 'active')
          .executeTakeFirst();
        if (!item)
          throw new ApiException(
            400,
            'VALIDATION_FAILED',
            'Request validation failed',
            [{ field: 'itemId', message: 'Choose an item from your menu.' }],
          );
      }
      const row = await trx
        .updateTable('external_item_links')
        .set({ item_id: itemId })
        .where('id', '=', id)
        .returning('id')
        .executeTakeFirst();
      if (!row)
        throw new ApiException(404, 'NOT_FOUND', 'This item was not found.');
    });
    return (await this.links()).find((link) => link.id === id)!;
  }

  // ---------------------------------------------------------------- the demo app

  private demo(): { platform: DemoDeliveryPlatform } {
    const platform = this.byKey.get('demo_delivery');
    if (!(platform instanceof DemoDeliveryPlatform))
      throw new ApiException(
        404,
        'NOT_FOUND',
        'The demo app is not available here.',
      );
    return { platform };
  }

  private async demoKeys(
    tenantId: string,
    outletId: string,
  ): Promise<Credentials> {
    const keys = await this.credentials.use(
      tenantId,
      'demo_delivery',
      outletId,
    );
    if (!keys?.settings.restaurantId || !keys.secrets.webhookSecret)
      throw new ApiException(
        409,
        'NOT_CONNECTED',
        'Connect the demo delivery app to this outlet first.',
      );
    return keys;
  }

  /**
   * Plays the part of the demo app: sends a test order made of two items
   * from the menu and one the menu does not have, exactly as a real app
   * would, signature and all.
   */
  async demoOrder(
    actor: AuthContext,
    outletId: string,
  ): Promise<{ platformOrderId: string; result: DeliveryResult }> {
    await this.outletAccess.assert(actor, outletId);
    const { platform } = this.demo();
    const keys = await this.demoKeys(actor.tenantId, outletId);
    const menu = await this.tenantDb.run((trx) =>
      trx
        .selectFrom('menu_items')
        .select(['id', 'name', 'price_paise'])
        .where('status', '=', 'active')
        .orderBy('position')
        .limit(2)
        .execute(),
    );
    const items: ExternalItem[] = [
      ...menu.map((item, index) => ({
        platformItemId: `demo-${item.id.slice(0, 8)}`,
        name: item.name,
        quantity: index + 1,
        // Apps often list at a higher price than the counter.
        unitPricePaise: Math.round((item.price_paise * 1.1) / 100) * 100,
      })),
      {
        platformItemId: 'demo-combo-1',
        name: 'App-only combo meal',
        quantity: 1,
        unitPricePaise: 24900,
      },
    ];
    const subtotal = items.reduce(
      (sum, item) => sum + item.unitPricePaise * item.quantity,
      0,
    );
    const discount = Math.round(subtotal * 0.1);
    const tax = Math.round((subtotal - discount) * 0.05);
    const platformOrderId = `DEMO-${randomInt(100000, 999999)}`;
    const message = platform.message(
      keys.settings.restaurantId,
      keys.secrets.webhookSecret,
      {
        type: 'order.placed',
        order: {
          platformOrderId,
          customerName: 'Test Customer',
          deliveryAddress: '12 Park Street (test order)',
          note: 'Test order from the demo app. Less spicy.',
          items,
          amounts: {
            subtotalPaise: subtotal,
            discountPaise: discount,
            taxPaise: tax,
            chargesPaise: 2000,
            totalPaise: subtotal - discount + tax + 2000,
          },
        },
      },
    );
    const result = await this.webhook(
      platform.key,
      message.rawBody,
      message.signature,
    );
    return { platformOrderId, result };
  }

  /** The demo app cancels one of its orders. */
  async demoCancel(
    actor: AuthContext,
    id: string,
  ): Promise<{ result: DeliveryResult }> {
    const { platform } = this.demo();
    const row = await this.tenantDb.run((trx) =>
      trx
        .selectFrom('external_orders')
        .select(['outlet_id', 'platform_order_id', 'platform'])
        .where('id', '=', id)
        .executeTakeFirst(),
    );
    if (!row || row.platform !== platform.key)
      throw new ApiException(404, 'NOT_FOUND', 'This order was not found.');
    await this.outletAccess.assert(actor, row.outlet_id);
    const keys = await this.demoKeys(actor.tenantId, row.outlet_id);
    const message = platform.message(
      keys.settings.restaurantId,
      keys.secrets.webhookSecret,
      {
        type: 'order.cancelled',
        reason: 'The customer cancelled',
        order: {
          platformOrderId: row.platform_order_id,
          customerName: null,
          deliveryAddress: null,
          note: null,
          items: [],
          amounts: {
            subtotalPaise: 0,
            discountPaise: 0,
            taxPaise: 0,
            chargesPaise: 0,
            totalPaise: 0,
          },
        },
      },
    );
    return {
      result: await this.webhook(
        platform.key,
        message.rawBody,
        message.signature,
      ),
    };
  }
}
