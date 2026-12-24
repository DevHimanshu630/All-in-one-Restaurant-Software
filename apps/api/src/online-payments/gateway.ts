import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

/** A restaurant's own keys at the gateway. The money goes to the restaurant, not to us. */
export interface GatewayKeys {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
}

export type GatewayOutcome = 'pending' | 'succeeded' | 'failed';

/** Where a payment stands at the gateway, in our own words. */
export interface GatewayPayment {
  outcome: GatewayOutcome;
  paymentId: string | null;
  amountPaise: number | null;
  /** For example "upi" or "card". Never a card number or a UPI id. */
  method: string | null;
  failureReason: string | null;
}

export interface GatewayRefund {
  refundId: string;
  outcome: GatewayOutcome;
  failureReason: string | null;
}

/** A message the gateway sent us, after its signature was checked. */
export interface GatewayMessage {
  /** The gateway's own id of this message. The same message twice has the same id. */
  id: string;
  type: string;
  about: 'payment' | 'refund';
  orderId: string | null;
  paymentId: string | null;
  refundId: string | null;
  amountPaise: number;
  outcome: 'succeeded' | 'failed';
  method: string | null;
  failureReason: string | null;
}

/**
 * A payment gateway for customers paying a bill. A real gateway (Razorpay,
 * for one) is added by writing these methods for it; nothing else in the
 * product knows which gateway is in use.
 */
export interface CustomerGateway {
  readonly name: string;
  /** False when customers cannot pay online at all. */
  readonly online: boolean;
  /** True for the stand-in: the pay page then shows its own pretend bank screen. */
  readonly pretend: boolean;
  createOrder(
    keys: GatewayKeys,
    order: { amountPaise: number; receipt: string },
  ): Promise<{ orderId: string; checkout: Record<string, string | number> }>;
  /**
   * Reads which order or refund a message is about, before anything is
   * trusted: it is only used to find whose secret to check the signature with.
   */
  peek(rawBody: string): { orderId?: string; refundId?: string } | undefined;
  /** Checks the signature and reads the message. `undefined`: the signature is wrong. */
  readWebhook(
    rawBody: string,
    signature: string | undefined,
    webhookSecret: string,
  ): GatewayMessage | undefined;
  /** Asks the gateway where a payment stands. */
  fetchPayment(keys: GatewayKeys, orderId: string): Promise<GatewayPayment>;
  /** Asks for money back. The same `key` again must give the same refund, not a second one. */
  refund(
    keys: GatewayKeys,
    refund: { paymentId: string; amountPaise: number; key: string },
  ): Promise<GatewayRefund>;
  fetchRefund(keys: GatewayKeys, refundId: string): Promise<GatewayRefund>;
}

/** Online payment is switched off. */
export class NoGateway implements CustomerGateway {
  readonly name = 'none';
  readonly online = false;
  readonly pretend = false;
  private off(): never {
    throw new Error('Online payment is not set up.');
  }
  createOrder(): never {
    return this.off();
  }
  peek(): undefined {
    return undefined;
  }
  readWebhook(): undefined {
    return undefined;
  }
  fetchPayment(): never {
    return this.off();
  }
  refund(): never {
    return this.off();
  }
  fetchRefund(): never {
    return this.off();
  }
}

interface PretendOrder {
  amountPaise: number;
  payment: GatewayPayment;
}
interface PretendRefund extends GatewayRefund {
  paymentId: string;
  amountPaise: number;
}

/**
 * A stand-in for a gateway, for development, tests and the team's server. It
 * takes no money. It behaves like a real one where it matters: the browser
 * cannot confirm a payment, only a message signed with the restaurant's
 * webhook secret can; that message may arrive twice, late or with the wrong
 * amount; a refund is confirmed later; and the gateway can be down.
 *
 * What it knows lives in memory, so a restart forgets payments in progress,
 * which then run out of time like any abandoned payment.
 */
export class PretendGateway implements CustomerGateway {
  readonly name = 'test';
  readonly online = true;
  readonly pretend = true;
  private readonly orders = new Map<string, PretendOrder>();
  private readonly refunds = new Map<string, PretendRefund>();
  private readonly refundKeys = new Map<string, string>();
  /** Tests switch this on to see what happens when the gateway cannot be reached. */
  down = false;
  /** How refunds end when asked for. Tests change it. */
  refundsEnd: GatewayOutcome = 'pending';
  /** How many refunds were really made. Tests count them. */
  refundsMade = 0;
  /** Tests switch this off to hold a refund at "on its way" until the bank's message comes. */
  finishRefundsWhenAsked = true;
  ordersMade = 0;

  private reach(): void {
    if (this.down) throw new Error('The payment gateway did not answer.');
  }

  createOrder(
    _keys: GatewayKeys,
    order: { amountPaise: number },
  ): Promise<{ orderId: string; checkout: Record<string, string | number> }> {
    this.reach();
    const orderId = `test_order_${randomUUID().replace(/-/g, '')}`;
    this.orders.set(orderId, {
      amountPaise: order.amountPaise,
      payment: {
        outcome: 'pending',
        paymentId: null,
        amountPaise: null,
        method: null,
        failureReason: null,
      },
    });
    this.ordersMade += 1;
    return Promise.resolve({
      orderId,
      checkout: { orderId, amountPaise: order.amountPaise },
    });
  }

  peek(rawBody: string): { orderId?: string; refundId?: string } | undefined {
    try {
      const body = JSON.parse(rawBody) as Record<string, unknown>;
      return {
        orderId: typeof body.orderId === 'string' ? body.orderId : undefined,
        refundId: typeof body.refundId === 'string' ? body.refundId : undefined,
      };
    } catch {
      return undefined;
    }
  }

  sign(rawBody: string, webhookSecret: string): string {
    return createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
  }

  readWebhook(
    rawBody: string,
    signature: string | undefined,
    webhookSecret: string,
  ): GatewayMessage | undefined {
    if (!signature) return undefined;
    const expected = Buffer.from(this.sign(rawBody, webhookSecret), 'hex');
    const given = Buffer.from(signature, 'hex');
    if (expected.length !== given.length || !timingSafeEqual(expected, given))
      return undefined;
    try {
      const body = JSON.parse(rawBody) as Partial<GatewayMessage>;
      if (
        typeof body.id !== 'string' ||
        !Number.isSafeInteger(body.amountPaise) ||
        (body.outcome !== 'succeeded' && body.outcome !== 'failed')
      )
        return undefined;
      const text = (value: unknown) =>
        typeof value === 'string' ? value : null;
      return {
        id: body.id,
        type: text(body.type) ?? 'payment',
        about: body.about === 'refund' ? 'refund' : 'payment',
        orderId: text(body.orderId),
        paymentId: text(body.paymentId),
        refundId: text(body.refundId),
        amountPaise: body.amountPaise!,
        outcome: body.outcome,
        method: text(body.method),
        failureReason: text(body.failureReason),
      };
    } catch {
      return undefined;
    }
  }

  fetchPayment(_keys: GatewayKeys, orderId: string): Promise<GatewayPayment> {
    this.reach();
    const order = this.orders.get(orderId);
    return Promise.resolve(
      order?.payment ?? {
        outcome: 'pending',
        paymentId: null,
        amountPaise: null,
        method: null,
        failureReason: null,
      },
    );
  }

  refund(
    _keys: GatewayKeys,
    refund: { paymentId: string; amountPaise: number; key: string },
  ): Promise<GatewayRefund> {
    this.reach();
    const known = this.refundKeys.get(refund.key);
    if (known) return Promise.resolve(this.refunds.get(known)!);
    const refundId = `test_refund_${randomUUID().replace(/-/g, '')}`;
    const made: PretendRefund = {
      refundId,
      outcome: this.refundsEnd,
      failureReason:
        this.refundsEnd === 'failed' ? 'The bank declined the refund.' : null,
      paymentId: refund.paymentId,
      amountPaise: refund.amountPaise,
    };
    this.refunds.set(refundId, made);
    this.refundKeys.set(refund.key, refundId);
    this.refundsMade += 1;
    return Promise.resolve(made);
  }

  fetchRefund(_keys: GatewayKeys, refundId: string): Promise<GatewayRefund> {
    this.reach();
    const refund = this.refunds.get(refundId);
    if (!refund) return Promise.reject(new Error('No such refund.'));
    // The pretend bank finishes a refund by the time it is asked about, so
    // the whole flow can be tried by hand: asked for, on its way, done.
    if (refund.outcome === 'pending' && this.finishRefundsWhenAsked)
      refund.outcome = 'succeeded';
    return Promise.resolve(refund);
  }

  // What follows is the pretend bank: what a customer or the bank does.

  /**
   * The customer pays, or the payment fails. Returns the message the gateway
   * then sends, signed. `amountPaise` is only given to pretend the gateway
   * reports a different amount.
   */
  customerPays(
    orderId: string,
    webhookSecret: string,
    outcome: 'succeeded' | 'failed',
    options: { amountPaise?: number; eventId?: string; method?: string } = {},
  ): { rawBody: string; signature: string } {
    const order = this.orders.get(orderId);
    const amountPaise = options.amountPaise ?? order?.amountPaise ?? 0;
    const paymentId =
      order?.payment.paymentId ?? `test_pay_${randomUUID().replace(/-/g, '')}`;
    const payment: GatewayPayment = {
      outcome,
      paymentId,
      amountPaise,
      method: options.method ?? 'upi',
      failureReason:
        outcome === 'failed' ? 'The bank declined the payment.' : null,
    };
    // Money once taken stays taken, whatever is said afterwards.
    if (order && order.payment.outcome !== 'succeeded') order.payment = payment;
    return this.message(webhookSecret, {
      id: options.eventId,
      about: 'payment',
      orderId,
      paymentId,
      refundId: null,
      amountPaise,
      outcome,
      method: payment.method,
      failureReason: payment.failureReason,
    });
  }

  /** The bank finishes a refund. Returns the message the gateway then sends. */
  bankRefunds(
    refundId: string,
    webhookSecret: string,
    outcome: 'succeeded' | 'failed',
    eventId?: string,
  ): { rawBody: string; signature: string } {
    const refund = this.refunds.get(refundId);
    if (refund && refund.outcome === 'pending') {
      refund.outcome = outcome;
      refund.failureReason =
        outcome === 'failed' ? 'The bank declined the refund.' : null;
    }
    return this.message(webhookSecret, {
      id: eventId,
      about: 'refund',
      orderId: null,
      paymentId: refund?.paymentId ?? null,
      refundId,
      amountPaise: refund?.amountPaise ?? 0,
      outcome,
      method: null,
      failureReason:
        outcome === 'failed' ? 'The bank declined the refund.' : null,
    });
  }

  message(
    webhookSecret: string,
    event: Omit<GatewayMessage, 'id' | 'type'> & { id?: string },
  ): { rawBody: string; signature: string } {
    const rawBody = JSON.stringify({
      ...event,
      id: event.id ?? `test_event_${randomUUID().replace(/-/g, '')}`,
      type: `${event.about}.${event.outcome}`,
    });
    return { rawBody, signature: this.sign(rawBody, webhookSecret) };
  }
}

export const CUSTOMER_GATEWAY = Symbol('CUSTOMER_GATEWAY');
