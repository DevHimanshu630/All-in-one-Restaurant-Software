import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

/** What a gateway told us about one payment, in our own words. */
export interface GatewayEvent {
  /** The gateway's own id of this message. The same message twice has the same id. */
  id: string;
  type: string;
  orderId: string;
  paymentId: string | null;
  amountPaise: number;
  outcome: 'succeeded' | 'failed';
  /** For example "upi" or "card". Never a card number or a UPI id. */
  method: string | null;
  failureReason: string | null;
}

export interface GatewayOrder {
  orderId: string;
  /** What the browser needs to open the gateway's payment page. Never a secret. */
  checkout: Record<string, string | number>;
}

/**
 * A payment gateway, as much of it as subscriptions need. A real gateway
 * (Razorpay, for one) is added by writing these three methods for it;
 * nothing else in the product knows which gateway is in use.
 */
export interface PaymentProvider {
  readonly name: string;
  /** False when restaurants cannot pay online and the platform team records payments by hand. */
  readonly online: boolean;
  createOrder(order: {
    invoiceId: string;
    invoiceNumber: string;
    amountPaise: number;
  }): Promise<GatewayOrder>;
  /**
   * Checks that a message really came from the gateway, and reads it.
   * `undefined` means the signature is wrong: the message must be ignored.
   */
  readWebhook(
    rawBody: string,
    signature: string | undefined,
  ): GatewayEvent | undefined;
}

/** Online payment is switched off. */
export class NoProvider implements PaymentProvider {
  readonly name = 'none';
  readonly online = false;
  createOrder(): Promise<GatewayOrder> {
    return Promise.reject(new Error('Online payment is not set up.'));
  }
  readWebhook(): undefined {
    return undefined;
  }
}

/**
 * A stand-in for a gateway, for development, tests and the team's server. It
 * takes no money. It behaves like a real one where it matters: the browser
 * cannot confirm a payment, only a message signed with the server's secret
 * can, and that message may arrive twice or with the wrong amount.
 */
export class TestProvider implements PaymentProvider {
  readonly name = 'test';
  readonly online = true;

  constructor(private readonly secret: string) {}

  createOrder(order: { amountPaise: number }): Promise<GatewayOrder> {
    const orderId = `test_order_${randomUUID().replace(/-/g, '')}`;
    return Promise.resolve({
      orderId,
      checkout: { orderId, amountPaise: order.amountPaise },
    });
  }

  sign(rawBody: string): string {
    return createHmac('sha256', this.secret).update(rawBody).digest('hex');
  }

  readWebhook(
    rawBody: string,
    signature: string | undefined,
  ): GatewayEvent | undefined {
    if (!signature) return undefined;
    const expected = Buffer.from(this.sign(rawBody), 'hex');
    const given = Buffer.from(signature, 'hex');
    if (expected.length !== given.length || !timingSafeEqual(expected, given))
      return undefined;
    try {
      const body = JSON.parse(rawBody) as Partial<GatewayEvent>;
      if (
        typeof body.id !== 'string' ||
        typeof body.orderId !== 'string' ||
        !Number.isSafeInteger(body.amountPaise) ||
        (body.outcome !== 'succeeded' && body.outcome !== 'failed')
      )
        return undefined;
      return {
        id: body.id,
        type: typeof body.type === 'string' ? body.type : 'payment',
        orderId: body.orderId,
        paymentId: typeof body.paymentId === 'string' ? body.paymentId : null,
        amountPaise: body.amountPaise!,
        outcome: body.outcome,
        method: typeof body.method === 'string' ? body.method : null,
        failureReason:
          typeof body.failureReason === 'string' ? body.failureReason : null,
      };
    } catch {
      return undefined;
    }
  }

  /** The message this gateway would send for an order: used by the test checkout page and by tests. */
  message(event: Omit<GatewayEvent, 'id' | 'type'> & { id?: string }): {
    rawBody: string;
    signature: string;
  } {
    const rawBody = JSON.stringify({
      id: event.id ?? `test_event_${randomUUID().replace(/-/g, '')}`,
      type:
        event.outcome === 'succeeded' ? 'payment.captured' : 'payment.failed',
      ...event,
    });
    return { rawBody, signature: this.sign(rawBody) };
  }
}

export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');
