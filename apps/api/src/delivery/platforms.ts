import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Credentials } from '../integrations/credentials.service.js';
import type { PlatformStatus } from './delivery-outbox.service.js';

/** One item of an order as a delivery app sends it, in our own words. */
export interface ExternalItem {
  /** The app's id of the item on its own menu. */
  platformItemId: string;
  name: string;
  quantity: number;
  unitPricePaise: number;
  note?: string | null;
}

/**
 * An order from a delivery app, in the one shape the rest of the product
 * understands. Every adapter turns its app's message into this.
 */
export interface ExternalOrder {
  platformOrderId: string;
  customerName: string | null;
  deliveryAddress: string | null;
  note: string | null;
  items: ExternalItem[];
  /** As the app worked them out. They are stored, never worked out again. */
  amounts: {
    subtotalPaise: number;
    discountPaise: number;
    taxPaise: number;
    chargesPaise: number;
    totalPaise: number;
  };
}

export interface PlatformEvent {
  /** The app's own id of this message. The same message twice has the same id. */
  id: string;
  type: 'order.placed' | 'order.updated' | 'order.cancelled';
  order: ExternalOrder;
  /** Why the app cancelled, when it says. */
  reason: string | null;
}

/**
 * A delivery app. Swiggy and Zomato are added by writing these methods for
 * their official partner APIs; nothing else in the product changes.
 */
export interface DeliveryPlatform {
  /** The same key as in the list of outside services. */
  readonly key: string;
  readonly name: string;
  /** The setting that holds the restaurant's id at the app. */
  readonly restaurantIdSetting: string;
  /** Reads which restaurant a message is for, before anything is trusted. */
  peek(rawBody: string): string | undefined;
  /** Checks that the message is really from the app and reads it. `undefined`: it is not. */
  read(
    rawBody: string,
    signature: string | undefined,
    credentials: Credentials,
  ): PlatformEvent | undefined;
  /** Tells the app that an order moved on. The same `key` again must not count twice. */
  sendStatus(
    credentials: Credentials,
    update: { platformOrderId: string; status: PlatformStatus; key: string },
  ): Promise<void>;
}

const whole = (value: unknown) =>
  Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : 0;
const text = (value: unknown, max = 200) =>
  typeof value === 'string' && value.trim() !== ''
    ? value.trim().slice(0, max)
    : null;

/**
 * A stand-in for a delivery app, for trying the order flow and for tests. It
 * is not a real service. Its messages are our own order shape, signed with
 * the outlet's webhook secret; what we tell it is kept in memory.
 */
export class DemoDeliveryPlatform implements DeliveryPlatform {
  readonly key = 'demo_delivery';
  readonly name = 'Demo delivery app';
  readonly restaurantIdSetting = 'restaurantId';
  /** What we told the app, oldest first. Tests read it. */
  readonly told: {
    restaurantId: string;
    platformOrderId: string;
    status: PlatformStatus;
    key: string;
  }[] = [];
  /** Tests switch this on to see what happens when the app cannot be reached. */
  down = false;

  peek(rawBody: string): string | undefined {
    try {
      const body = JSON.parse(rawBody) as { restaurantId?: unknown };
      return typeof body.restaurantId === 'string'
        ? body.restaurantId
        : undefined;
    } catch {
      return undefined;
    }
  }

  sign(rawBody: string, secret: string): string {
    return createHmac('sha256', secret).update(rawBody).digest('hex');
  }

  read(
    rawBody: string,
    signature: string | undefined,
    credentials: Credentials,
  ): PlatformEvent | undefined {
    const secret = credentials.secrets.webhookSecret;
    if (!signature || !secret) return undefined;
    const expected = Buffer.from(this.sign(rawBody, secret), 'hex');
    const given = Buffer.from(signature, 'hex');
    if (expected.length !== given.length || !timingSafeEqual(expected, given))
      return undefined;
    try {
      const body = JSON.parse(rawBody) as Record<string, unknown>;
      const order = (body.order ?? {}) as Record<string, unknown>;
      const amounts = (order.amounts ?? {}) as Record<string, unknown>;
      const id = text(body.id);
      const platformOrderId = text(order.platformOrderId, 60);
      if (
        !id ||
        !platformOrderId ||
        (body.type !== 'order.placed' &&
          body.type !== 'order.updated' &&
          body.type !== 'order.cancelled')
      )
        return undefined;
      const items = Array.isArray(order.items) ? order.items : [];
      return {
        id,
        type: body.type,
        reason: text(body.reason),
        order: {
          platformOrderId,
          customerName: text(order.customerName, 80),
          deliveryAddress: text(order.deliveryAddress, 300),
          note: text(order.note, 300),
          items: items.slice(0, 100).map((raw: Record<string, unknown>) => ({
            platformItemId: text(raw.platformItemId, 60) ?? '',
            name: text(raw.name, 120) ?? 'Item',
            quantity: Math.max(1, whole(raw.quantity)),
            unitPricePaise: whole(raw.unitPricePaise),
            note: text(raw.note, 120),
          })),
          amounts: {
            subtotalPaise: whole(amounts.subtotalPaise),
            discountPaise: whole(amounts.discountPaise),
            taxPaise: whole(amounts.taxPaise),
            chargesPaise: whole(amounts.chargesPaise),
            totalPaise: whole(amounts.totalPaise),
          },
        },
      };
    } catch {
      return undefined;
    }
  }

  sendStatus(
    credentials: Credentials,
    update: { platformOrderId: string; status: PlatformStatus; key: string },
  ): Promise<void> {
    if (this.down)
      return Promise.reject(new Error('The delivery app did not answer.'));
    if (!this.told.some((t) => t.key === update.key))
      this.told.push({
        restaurantId: credentials.settings.restaurantId ?? '',
        ...update,
      });
    return Promise.resolve();
  }

  /** A message as this app would send it, signed. Used by "send a test order" and by tests. */
  message(
    restaurantId: string,
    secret: string,
    event: Omit<PlatformEvent, 'id' | 'reason'> & {
      id?: string;
      reason?: string | null;
    },
  ): { rawBody: string; signature: string } {
    const rawBody = JSON.stringify({
      id: event.id ?? `demo_event_${randomUUID().replace(/-/g, '')}`,
      restaurantId,
      type: event.type,
      reason: event.reason ?? null,
      order: event.order,
    });
    return { rawBody, signature: this.sign(rawBody, secret) };
  }
}

export const DELIVERY_PLATFORMS = Symbol('DELIVERY_PLATFORMS');
