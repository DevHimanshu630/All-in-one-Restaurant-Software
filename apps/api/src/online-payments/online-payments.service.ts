import { randomBytes, randomUUID } from 'node:crypto';
import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
  Optional,
} from '@nestjs/common';
import type { Selectable, Transaction } from 'kysely';
import type { AuthContext } from '../auth/auth.types.js';
import { BillsService } from '../billing/bills.service.js';
import { ApiException } from '../common/api-error.js';
import { ENV, type Env } from '../config/env.js';
import { PlatformDbService } from '../database/platform-db.service.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import type {
  Database,
  OnlinePaymentStatus,
  OnlinePaymentsTable,
  OnlineRefundsTable,
} from '../database/types.js';
import { CredentialsService } from '../integrations/credentials.service.js';
import { IntegrationMessagesService } from '../integrations/messages.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { MonitoringService } from '../platform/monitoring.service.js';
import {
  CUSTOMER_GATEWAY,
  type CustomerGateway,
  type GatewayKeys,
  type GatewayMessage,
  type GatewayPayment,
  type GatewayRefund,
  PretendGateway,
} from './gateway.js';

type Trx = Transaction<Database>;
type PaymentRow = Selectable<OnlinePaymentsTable>;
type RefundRow = Selectable<OnlineRefundsTable>;
type IssueContext = Awaited<ReturnType<BillsService['issueContext']>>;

/** A payment link is good for this long. After that the customer asks for a new one. */
export const PAYMENT_EXPIRES_MS = 15 * 60 * 1000;
/** A payment still open after this long is checked with the gateway. */
const CHECK_AFTER_MS = 2 * 60 * 1000;
const EVERY_MS = 60 * 1000;
const PROVIDER = 'payment_gateway';

const rupees = (paise: number) => `₹${(paise / 100).toFixed(2)}`;
const fieldError = (field: string, message: string) =>
  new ApiException(400, 'VALIDATION_FAILED', 'Request validation failed', [
    { field, message },
  ]);
const notFound = () =>
  new ApiException(404, 'NOT_FOUND', 'This payment was not found.');
const pgError = (error: unknown) =>
  (error ?? {}) as { code?: string; constraint?: string };

export interface OnlineRefundView {
  id: string;
  amountPaise: number;
  reason: string;
  status: 'pending' | 'succeeded' | 'failed';
  failureReason: string | null;
  createdAt: string;
  finishedAt: string | null;
  createdByName: string;
}

export interface OnlinePaymentView {
  id: string;
  billId: string;
  status: OnlinePaymentStatus;
  amountPaise: number;
  method: string | null;
  failureReason: string | null;
  needsReview: boolean;
  reviewNote: string | null;
  /** The link the customer opens to pay. */
  payUrl: string;
  expiresAt: string;
  createdAt: string;
  finishedAt: string | null;
  createdByName: string;
  /** Money sent back, or on its way back. */
  refundedPaise: number;
  refundablePaise: number;
  refunds: OnlineRefundView[];
}

/** What the customer's pay page shows. Nothing here is secret. */
export interface PayPage {
  status: OnlinePaymentStatus;
  amountPaise: number;
  restaurantName: string;
  outletName: string;
  billNumber: string | null;
  failureReason: string | null;
  expiresAt: string;
  paidAt: string | null;
  /** True when the customer can ask for a fresh try at paying this bill. */
  canRetry: boolean;
  /** What the browser needs to open the gateway's page. Only while the payment is open. */
  checkout: {
    gateway: string;
    keyId: string;
    orderId: string;
    amountPaise: number;
  } | null;
  /** True when the stand-in gateway is in use and no money moves. */
  pretend: boolean;
}

export type WebhookResult =
  'applied' | 'duplicate' | 'ignored' | 'flagged' | 'unknown' | 'bad_signature';

/**
 * Customers paying a bill online, and refunds of those payments.
 *
 * The rules that keep money right:
 *  - the amount is what the bill still owes, read from the database;
 *  - a bill has one open payment at a time;
 *  - only a message signed with the restaurant's webhook secret, or the
 *    gateway's own answer to our question, can mark a payment as paid;
 *  - every change of status happens with the bill and the payment locked, so
 *    two messages at once cannot both apply;
 *  - a paid payment never goes back to unpaid.
 */
@Injectable()
export class OnlinePaymentsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OnlinePaymentsService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly platform: PlatformDbService,
    private readonly bills: BillsService,
    private readonly credentials: CredentialsService,
    @Inject(CUSTOMER_GATEWAY) private readonly gateway: CustomerGateway,
    @Inject(ENV) private readonly env: Env,
    @Optional() private readonly messages?: IntegrationMessagesService,
    @Optional() private readonly notifications?: NotificationsService,
    @Optional() private readonly monitoring?: MonitoringService,
  ) {}

  onModuleInit(): void {
    if (!this.gateway.online) return;
    this.timer = setInterval(() => void this.tick(), EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.run();
      await this.monitoring?.job('online_payments', true);
    } catch (error) {
      this.logger.error(
        'Checking open online payments failed',
        error instanceof Error ? error.stack : String(error),
      );
      await this.monitoring?.job('online_payments', false, error);
    } finally {
      this.running = false;
    }
  }

  // ---------------------------------------------------------------- keys

  private async keys(tenantId: string): Promise<GatewayKeys | undefined> {
    if (!this.gateway.online) return undefined;
    const found = await this.credentials.use(tenantId, PROVIDER);
    if (!found) return undefined;
    const { keyId } = found.settings;
    const { keySecret, webhookSecret } = found.secrets;
    if (!keyId || !keySecret || !webhookSecret) return undefined;
    return { keyId, keySecret, webhookSecret };
  }

  /** Whether this restaurant can take online payments right now, and if not, why. */
  async availability(
    tenantId: string,
  ): Promise<{ available: boolean; reason: string | null; pretend: boolean }> {
    if (!this.gateway.online)
      return {
        available: false,
        reason: 'Online payment is not switched on for this system yet.',
        pretend: false,
      };
    if (!(await this.keys(tenantId)))
      return {
        available: false,
        reason:
          'Add your payment gateway keys under Settings → Connections to take online payments.',
        pretend: this.gateway.pretend,
      };
    return { available: true, reason: null, pretend: this.gateway.pretend };
  }

  // ---------------------------------------------------------------- start

  /**
   * Starts an online payment for what a bill still owes and returns the link
   * the customer pays at. Asking again for the same bill gives the same open
   * payment: nothing new is made at the gateway.
   */
  async start(
    actor: AuthContext,
    billId: string,
    idempotencyKey: string,
  ): Promise<OnlinePaymentView> {
    const header = await this.tenantDb.run((trx) =>
      this.bills.find(trx, actor, billId),
    );
    const context = await this.bills.issueContext(header.outlet_id);
    const id = await this.open(
      actor.tenantId,
      actor,
      billId,
      idempotencyKey,
      context,
    );
    return this.view(actor.tenantId, id);
  }

  private async open(
    tenantId: string,
    actor: AuthContext,
    billId: string,
    idempotencyKey: string,
    context?: IssueContext,
  ): Promise<string> {
    const keys = await this.keys(tenantId);
    if (!keys) {
      const { reason } = await this.availability(tenantId);
      throw new ApiException(
        409,
        'ONLINE_PAYMENT_NOT_SET_UP',
        reason ?? 'Online payment is not set up.',
      );
    }
    const byKey = () =>
      this.tenantDb.withTenant(tenantId, (trx) =>
        trx
          .selectFrom('online_payments')
          .select(['id', 'bill_id'])
          .where('idempotency_key', '=', idempotencyKey)
          .executeTakeFirst(),
      );
    const same = (seen: { id: string; bill_id: string }) => {
      if (seen.bill_id !== billId)
        throw new ApiException(
          409,
          'PAYMENT_KEY_USED',
          'This payment was already started for another bill.',
        );
      return seen.id;
    };
    const seen = await byKey();
    if (seen) return same(seen);

    try {
      const made = await this.bills.issuing(() =>
        this.tenantDb.withTenant(tenantId, async (trx) => {
          // The bill stays locked until the payment is written down, so two
          // requests at once cannot each make an order at the gateway.
          let bill = await this.bills.lock(trx, billId);
          if (bill.status === 'draft') {
            if (!context) throw new Error('A draft bill needs its settings.');
            bill = await this.bills.issue(trx, actor, bill, context);
          }
          if (bill.status === 'cancelled')
            throw new ApiException(
              409,
              'BILL_CANCELLED',
              'This bill was cancelled and cannot be paid.',
            );
          const due = bill.total_paise - bill.paid_paise;
          if (bill.status === 'paid' || due <= 0)
            throw new ApiException(
              409,
              'BILL_PAID',
              'This bill is already paid.',
            );
          const open = await trx
            .selectFrom('online_payments')
            .selectAll()
            .where('bill_id', '=', billId)
            .where('status', '=', 'pending')
            .forUpdate()
            .executeTakeFirst();
          if (open) {
            if (open.amount_paise === due && open.expires_at > new Date())
              return { id: open.id, fresh: false };
            // It no longer fits the bill (part was paid at the counter), or
            // it ran out of time. It is closed and a new one takes its place.
            await trx
              .updateTable('online_payments')
              .set({
                status: open.expires_at > new Date() ? 'cancelled' : 'expired',
                finished_at: new Date(),
              })
              .where('id', '=', open.id)
              .execute();
          }
          let order: Awaited<ReturnType<CustomerGateway['createOrder']>>;
          try {
            order = await this.gateway.createOrder(keys, {
              amountPaise: due,
              receipt: bill.invoice_number ?? bill.id,
            });
          } catch (error) {
            this.logger.error(
              `The gateway could not start a payment for bill ${billId}`,
              error instanceof Error ? error.stack : String(error),
            );
            void this.messages?.received({
              tenantId,
              outletId: bill.outlet_id,
              provider: PROVIDER,
              kind: 'payment.start',
              status: 'failed',
              summary: `Could not start an online payment of ${rupees(due)}`,
              error,
              subject: { type: 'bill', id: billId },
            });
            throw new ApiException(
              502,
              'GATEWAY_UNAVAILABLE',
              'The payment gateway did not answer. Try again in a moment, or take the payment another way.',
            );
          }
          const row = await trx
            .insertInto('online_payments')
            .values({
              tenant_id: tenantId,
              outlet_id: bill.outlet_id,
              bill_id: billId,
              amount_paise: due,
              gateway: this.gateway.name,
              gateway_order_id: order.orderId,
              idempotency_key: idempotencyKey,
              token: randomBytes(24).toString('base64url'),
              expires_at: new Date(Date.now() + PAYMENT_EXPIRES_MS),
              created_by: actor.userId,
            })
            .returning('id')
            .executeTakeFirstOrThrow();
          await this.bills.audit(trx, actor, 'online_payment.started', {
            billId,
            outletId: bill.outlet_id,
            invoiceNumber: bill.invoice_number,
            amountPaise: due,
          });
          return { id: row.id, fresh: true };
        }),
      );
      return made.id;
    } catch (error) {
      const pg = pgError(error);
      if (
        pg.code === '23505' &&
        (pg.constraint === 'online_payments_idempotency_key' ||
          pg.constraint === 'online_payments_one_pending')
      ) {
        // The same request arrived twice at once: the other one made it.
        const again = await byKey();
        if (again) return same(again);
      }
      throw error;
    }
  }

  // ---------------------------------------------------------------- reading

  private async view(tenantId: string, id: string): Promise<OnlinePaymentView> {
    const [one] = await this.views(tenantId, { id });
    if (!one) throw notFound();
    return one;
  }

  private async views(
    tenantId: string,
    which: { id?: string; billId?: string },
  ): Promise<OnlinePaymentView[]> {
    return this.tenantDb.withTenant(tenantId, async (trx) => {
      let query = trx
        .selectFrom('online_payments')
        .innerJoin('users', 'users.id', 'online_payments.created_by')
        .selectAll('online_payments')
        .select('users.name as created_by_name');
      if (which.id) query = query.where('online_payments.id', '=', which.id);
      if (which.billId)
        query = query.where('online_payments.bill_id', '=', which.billId);
      const rows = await query
        .orderBy('online_payments.created_at', 'desc')
        .execute();
      if (rows.length === 0) return [];
      const refunds = await trx
        .selectFrom('online_refunds')
        .innerJoin('users', 'users.id', 'online_refunds.created_by')
        .selectAll('online_refunds')
        .select('users.name as created_by_name')
        .where(
          'online_payment_id',
          'in',
          rows.map((row) => row.id),
        )
        .orderBy('online_refunds.created_at')
        .execute();
      return rows.map((row) => {
        const mine = refunds.filter((r) => r.online_payment_id === row.id);
        const held = mine
          .filter((r) => r.status !== 'failed')
          .reduce((sum, r) => sum + r.amount_paise, 0);
        return {
          id: row.id,
          billId: row.bill_id,
          status: row.status,
          amountPaise: row.amount_paise,
          method: row.method,
          failureReason: row.failure_reason,
          needsReview: row.needs_review,
          reviewNote: row.review_note,
          payUrl: `${this.env.WEB_URL}/pay?token=${row.token}`,
          expiresAt: row.expires_at.toISOString(),
          createdAt: row.created_at.toISOString(),
          finishedAt: row.finished_at?.toISOString() ?? null,
          createdByName: row.created_by_name,
          refundedPaise: held,
          refundablePaise:
            row.status === 'succeeded' && row.gateway_payment_id
              ? row.amount_paise - held
              : 0,
          refunds: mine.map((r) => ({
            id: r.id,
            amountPaise: r.amount_paise,
            reason: r.reason,
            status: r.status,
            failureReason: r.failure_reason,
            createdAt: r.created_at.toISOString(),
            finishedAt: r.finished_at?.toISOString() ?? null,
            createdByName: r.created_by_name,
          })),
        };
      });
    });
  }

  /** Every try at paying a bill online, newest first: paid, failed and still open. */
  async listForBill(
    actor: AuthContext,
    billId: string,
  ): Promise<OnlinePaymentView[]> {
    await this.tenantDb.run((trx) => this.bills.find(trx, actor, billId));
    return this.views(actor.tenantId, { billId });
  }

  /** Finds a payment the person may see: it must be on a bill of an outlet they work at. */
  private async mine(actor: AuthContext, id: string): Promise<PaymentRow> {
    return this.tenantDb.run(async (trx) => {
      const row = await trx
        .selectFrom('online_payments')
        .selectAll()
        .where('id', '=', id)
        .executeTakeFirst();
      if (!row) throw notFound();
      await this.bills.find(trx, actor, row.bill_id);
      return row;
    });
  }

  // ---------------------------------------------------------------- the customer's page

  private async byToken(token: string) {
    const row = await this.platform.db
      .selectFrom('online_payments')
      .innerJoin('tenants', 'tenants.id', 'online_payments.tenant_id')
      .innerJoin('outlets', 'outlets.id', 'online_payments.outlet_id')
      .innerJoin('bills', 'bills.id', 'online_payments.bill_id')
      .selectAll('online_payments')
      .select([
        'tenants.name as tenant_name',
        'outlets.name as outlet_name',
        'bills.invoice_number',
        'bills.status as bill_status',
        'bills.total_paise',
        'bills.paid_paise',
      ])
      .where('online_payments.token', '=', token)
      .executeTakeFirst();
    if (!row)
      throw new ApiException(
        404,
        'NOT_FOUND',
        'This payment link is not valid. Ask the restaurant for a new one.',
      );
    return row;
  }

  async payPage(token: string): Promise<PayPage> {
    let row = await this.byToken(token);
    if (row.status === 'pending' && row.expires_at <= new Date()) {
      // Out of time. One last question to the gateway, then it is closed.
      await this.settle(row);
      row = await this.byToken(token);
    }
    const keys =
      row.status === 'pending' ? await this.keys(row.tenant_id) : undefined;
    const due = row.total_paise - row.paid_paise;
    return {
      status: row.status,
      amountPaise: row.amount_paise,
      restaurantName: row.tenant_name,
      outletName: row.outlet_name,
      billNumber: row.invoice_number,
      // The customer is told that it failed, in plain words; the gateway's own reason is for staff.
      failureReason:
        row.status === 'failed'
          ? 'The payment did not go through. No money was taken; if it was, your bank returns it in a few days.'
          : null,
      expiresAt: row.expires_at.toISOString(),
      paidAt:
        row.status === 'succeeded'
          ? (row.finished_at?.toISOString() ?? null)
          : null,
      canRetry:
        ['failed', 'cancelled', 'expired'].includes(row.status) &&
        !row.needs_review &&
        row.bill_status !== 'cancelled' &&
        row.bill_status !== 'draft' &&
        due > 0,
      checkout: keys
        ? {
            gateway: this.gateway.name,
            keyId: keys.keyId,
            orderId: row.gateway_order_id,
            amountPaise: row.amount_paise,
          }
        : null,
      pretend: this.gateway.pretend,
    };
  }

  /** The customer tries again after a failure. The same bill; never a second bill or order. */
  async retry(token: string): Promise<{ token: string }> {
    const row = await this.byToken(token);
    if (row.status === 'pending' && row.expires_at > new Date())
      return { token };
    if (row.status === 'succeeded')
      throw new ApiException(409, 'BILL_PAID', 'This bill is already paid.');
    const id = await this.open(
      row.tenant_id,
      this.actorOf(row),
      row.bill_id,
      randomUUID(),
    );
    const fresh = await this.platform.db
      .selectFrom('online_payments')
      .select('token')
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
    return { token: fresh.token };
  }

  /** The customer closed the payment page without paying. */
  async cancelByCustomer(token: string): Promise<PayPage> {
    const row = await this.byToken(token);
    if (row.status === 'pending') await this.settle(row, 'cancelled');
    return this.payPage(token);
  }

  /** Staff close an open link, for example when the customer pays cash instead. */
  async cancel(actor: AuthContext, id: string): Promise<OnlinePaymentView> {
    const row = await this.mine(actor, id);
    if (row.status === 'pending') await this.settle(row, 'cancelled');
    return this.view(actor.tenantId, id);
  }

  /** Staff ask "was this paid?" without waiting for the next automatic check. */
  async check(actor: AuthContext, id: string): Promise<OnlinePaymentView> {
    const row = await this.mine(actor, id);
    if (row.status === 'pending') await this.settle(row);
    const refunds = await this.tenantDb.run((trx) =>
      trx
        .selectFrom('online_refunds')
        .select('id')
        .where('online_payment_id', '=', id)
        .where('status', '=', 'pending')
        .execute(),
    );
    for (const refund of refunds)
      await this.pushRefund(actor.tenantId, refund.id);
    return this.view(actor.tenantId, id);
  }

  /**
   * The pretend bank page, for the stand-in gateway only: the "customer"
   * pays or the payment fails, and the gateway's signed message arrives
   * exactly as a real one would.
   */
  async pretend(
    token: string,
    outcome: 'succeeded' | 'failed',
  ): Promise<PayPage> {
    if (!(this.gateway instanceof PretendGateway)) throw notFound();
    const row = await this.byToken(token);
    const keys = await this.keys(row.tenant_id);
    if (!keys) throw notFound();
    if (row.status === 'pending') {
      const message = this.gateway.customerPays(
        row.gateway_order_id,
        keys.webhookSecret,
        outcome,
      );
      await this.webhook(message.rawBody, message.signature);
    }
    return this.payPage(token);
  }

  // ---------------------------------------------------------------- messages from the gateway

  /**
   * A message from the gateway. Nothing in it is believed until its
   * signature has been checked with the secret of the restaurant it is about.
   */
  async webhook(
    rawBody: string,
    signature: string | undefined,
  ): Promise<WebhookResult> {
    const about = this.gateway.peek(rawBody);
    let tenantId: string | undefined;
    let payment: PaymentRow | undefined;
    let refund: RefundRow | undefined;
    if (about?.refundId) {
      refund = await this.platform.db
        .selectFrom('online_refunds')
        .selectAll()
        .where('gateway_refund_id', '=', about.refundId)
        .executeTakeFirst();
      tenantId = refund?.tenant_id;
    } else if (about?.orderId) {
      payment = await this.platform.db
        .selectFrom('online_payments')
        .selectAll()
        .where('gateway', '=', this.gateway.name)
        .where('gateway_order_id', '=', about.orderId)
        .executeTakeFirst();
      tenantId = payment?.tenant_id;
    }
    if (!tenantId) {
      this.logger.warn(
        'A payment message about a payment we do not know was ignored.',
      );
      return 'unknown';
    }
    const keys = await this.keys(tenantId);
    const message = keys
      ? this.gateway.readWebhook(rawBody, signature, keys.webhookSecret)
      : undefined;
    if (!message) {
      this.logger.warn(
        `A payment message with a wrong signature was rejected (restaurant ${tenantId}).`,
      );
      await this.messages?.received({
        tenantId,
        outletId: payment?.outlet_id ?? refund?.outlet_id,
        provider: PROVIDER,
        kind: 'payment.message',
        status: 'failed',
        summary: 'A payment message with a wrong signature was rejected',
        error: 'The signature did not match. Nothing was changed.',
      });
      return 'bad_signature';
    }

    let result: WebhookResult;
    let summary: string;
    if (message.about === 'refund' && refund) {
      result = await this.applyRefund(
        tenantId,
        refund.id,
        {
          refundId: refund.gateway_refund_id!,
          outcome: message.outcome,
          failureReason: message.failureReason,
        },
        message,
      );
      summary = `Refund of ${rupees(refund.amount_paise)} ${message.outcome === 'succeeded' ? 'confirmed' : 'failed'}`;
    } else if (message.about === 'payment' && payment) {
      result = await this.apply(
        tenantId,
        payment.id,
        {
          outcome: message.outcome,
          paymentId: message.paymentId,
          amountPaise: message.amountPaise,
          method: message.method,
          failureReason: message.failureReason,
        },
        message,
      );
      summary = `Online payment of ${rupees(message.amountPaise)} ${message.outcome}`;
    } else {
      return 'unknown';
    }
    if (result === 'duplicate' || result === 'ignored')
      this.logger.log(
        `Payment message ${message.id} changed nothing (${result}).`,
      );
    await this.messages?.received({
      tenantId,
      outletId: payment?.outlet_id ?? refund?.outlet_id,
      provider: PROVIDER,
      kind: message.type,
      status:
        result === 'applied'
          ? 'succeeded'
          : result === 'flagged'
            ? 'failed'
            : 'ignored',
      summary:
        result === 'duplicate'
          ? `${summary} (received again, nothing changed)`
          : result === 'ignored'
            ? `${summary} (too late to change anything)`
            : summary,
      error:
        result === 'flagged'
          ? 'This payment needs a person to look at it. See the bill.'
          : undefined,
      // The message has no card or UPI details in it; the method is a word like "upi".
      payload: {
        eventId: message.id,
        outcome: message.outcome,
        amountPaise: message.amountPaise,
        method: message.method,
        failureReason: message.failureReason,
      },
      subject: { type: 'bill', id: (payment?.bill_id ?? refund?.bill_id)! },
    });
    return result;
  }

  private actorOf(row: { tenant_id: string; created_by: string }): AuthContext {
    // What the gateway tells us is written down in the name of the person who started the payment.
    return {
      userId: row.created_by,
      tenantId: row.tenant_id,
      sessionId: '',
      role: 'owner',
      permissions: [],
      mustChangePassword: false,
    };
  }

  /** Writes a gateway message down once. False: it was here before. */
  private async remember(
    trx: Trx,
    tenantId: string,
    paymentId: string,
    message: GatewayMessage,
  ): Promise<string | undefined> {
    const row = await trx
      .insertInto('online_payment_events')
      .values({
        tenant_id: tenantId,
        gateway: this.gateway.name,
        event_id: message.id,
        online_payment_id: paymentId,
        type: message.type,
        result: 'received',
        payload: JSON.stringify(message),
      })
      .onConflict((oc) => oc.columns(['gateway', 'event_id']).doNothing())
      .returning('id')
      .executeTakeFirst();
    return row?.id;
  }

  /**
   * Takes what the gateway says about a payment and brings our record in
   * line. Safe to call any number of times, from a message or from a check.
   */
  private async apply(
    tenantId: string,
    id: string,
    said: GatewayPayment,
    message?: GatewayMessage,
  ): Promise<WebhookResult> {
    if (said.outcome === 'pending') return 'ignored';
    let paidBill: string | undefined;
    const result = await this.tenantDb.withTenant(
      tenantId,
      async (trx): Promise<WebhookResult> => {
        const eventId = message
          ? await this.remember(trx, tenantId, id, message)
          : undefined;
        if (message && !eventId) return 'duplicate';
        const done = async (outcome: WebhookResult, note: string) => {
          if (eventId)
            await trx
              .updateTable('online_payment_events')
              .set({ result: note })
              .where('id', '=', eventId)
              .execute();
          return outcome;
        };
        const head = await trx
          .selectFrom('online_payments')
          .select('bill_id')
          .where('id', '=', id)
          .executeTakeFirstOrThrow();
        // Always the bill first, then the payment: the same order everywhere, so nothing can deadlock.
        const bill = await this.bills.lock(trx, head.bill_id);
        const row = await trx
          .selectFrom('online_payments')
          .selectAll()
          .where('id', '=', id)
          .forUpdate()
          .executeTakeFirstOrThrow();
        const actor = this.actorOf(row);
        const now = new Date();

        if (said.outcome === 'failed') {
          // A late "failed" never undoes a payment, and a closed one stays closed.
          if (row.status !== 'pending') return done('ignored', 'ignored_final');
          await trx
            .updateTable('online_payments')
            .set({
              status: 'failed',
              failure_reason: said.failureReason ?? 'The payment failed.',
              method: said.method,
              finished_at: now,
              last_checked_at: now,
            })
            .where('id', '=', id)
            .execute();
          await this.bills.audit(trx, actor, 'online_payment.failed', {
            billId: bill.id,
            outletId: bill.outlet_id,
            invoiceNumber: bill.invoice_number,
            amountPaise: row.amount_paise,
            reason: said.failureReason,
          });
          return done('applied', 'applied_failed');
        }

        // From here on: the gateway says the money was taken.
        if (row.status === 'succeeded') return done('ignored', 'ignored_paid');
        const flag = async (
          status: OnlinePaymentStatus,
          note: string,
          why: string,
        ) => {
          await trx
            .updateTable('online_payments')
            .set({
              status,
              needs_review: true,
              review_note: note,
              gateway_payment_id: said.paymentId,
              method: said.method,
              failure_reason: status === 'failed' ? note : null,
              finished_at: now,
              last_checked_at: now,
            })
            .where('id', '=', id)
            .execute();
          await this.bills.audit(trx, actor, 'online_payment.needs_review', {
            billId: bill.id,
            outletId: bill.outlet_id,
            invoiceNumber: bill.invoice_number,
            amountPaise: said.amountPaise,
            note,
          });
          return done('flagged', why);
        };
        if (said.amountPaise !== row.amount_paise)
          return flag(
            'failed',
            `The gateway reported ${rupees(said.amountPaise ?? 0)} but this payment was for ${rupees(row.amount_paise)}. The bill was not marked paid. Check the payment in your gateway account.`,
            'flagged_amount',
          );
        const due = bill.total_paise - bill.paid_paise;
        if (bill.status === 'cancelled' || due < row.amount_paise)
          return flag(
            'succeeded',
            bill.status === 'cancelled'
              ? 'This money arrived after the bill was cancelled. It was not added to the bill. Refund it to the customer.'
              : 'This money arrived after the bill was paid another way. It was not added to the bill. Refund it to the customer.',
            'flagged_not_due',
          );

        const payment = await trx
          .insertInto('payments')
          .values({
            tenant_id: tenantId,
            outlet_id: bill.outlet_id,
            bill_id: bill.id,
            method: 'online',
            amount_paise: row.amount_paise,
            tendered_paise: null,
            change_paise: 0,
            reference: said.paymentId,
            card_last4: null,
            cash_session_id: null,
            // One online payment can become one payment on the bill, and no more.
            idempotency_key: row.id,
            created_by: row.created_by,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        const paid = bill.paid_paise + row.amount_paise;
        const fresh = await trx
          .updateTable('bills')
          .set({
            paid_paise: paid,
            status: paid >= bill.total_paise ? 'paid' : 'partially_paid',
          })
          .where('id', '=', bill.id)
          .returningAll()
          .executeTakeFirstOrThrow();
        if (fresh.status === 'paid') {
          await this.bills.completeOrderIfServed(trx, actor, fresh);
          paidBill = bill.id;
        }
        await trx
          .updateTable('online_payments')
          .set({
            status: 'succeeded',
            gateway_payment_id: said.paymentId,
            method: said.method,
            failure_reason: null,
            payment_id: payment.id,
            finished_at: now,
            last_checked_at: now,
          })
          .where('id', '=', id)
          .execute();
        await this.bills.audit(trx, actor, 'bill.payment_recorded', {
          billId: bill.id,
          outletId: bill.outlet_id,
          invoiceNumber: bill.invoice_number,
          method: 'online',
          amountPaise: row.amount_paise,
          reference: said.paymentId,
          paidInFull: fresh.status === 'paid',
        });
        return done('applied', 'applied_paid');
      },
    );
    // The receipt goes out in the background. It can never fail the payment.
    if (paidBill) void this.notifications?.billPaid(tenantId, paidBill);
    return result;
  }

  /**
   * Asks the gateway where an open payment stands and acts on the answer.
   * With `otherwise`, a payment the gateway has not been paid for is closed
   * with that status; without it, only when its time has run out.
   */
  private async settle(
    row: Pick<
      PaymentRow,
      'id' | 'tenant_id' | 'gateway_order_id' | 'expires_at'
    >,
    otherwise?: 'cancelled',
    now = new Date(),
  ): Promise<void> {
    const keys = await this.keys(row.tenant_id);
    let said: GatewayPayment | undefined;
    if (keys) {
      try {
        said = await this.gateway.fetchPayment(keys, row.gateway_order_id);
      } catch (error) {
        this.logger.warn(
          `The gateway could not be asked about payment ${row.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    if (said && said.outcome !== 'pending') {
      await this.apply(row.tenant_id, row.id, said);
      return;
    }
    const close: OnlinePaymentStatus | undefined =
      otherwise ?? (row.expires_at <= now ? 'expired' : undefined);
    // If the money turns up after all, the gateway's message still marks it paid.
    await this.tenantDb.withTenant(row.tenant_id, (trx) =>
      trx
        .updateTable('online_payments')
        .set(
          close
            ? { status: close, finished_at: now, last_checked_at: now }
            : { last_checked_at: now },
        )
        .where('id', '=', row.id)
        .where('status', '=', 'pending')
        .execute(),
    );
  }

  // ---------------------------------------------------------------- refunds

  /**
   * Sends money back through the gateway. It shows as refunded only when the
   * gateway confirms it. The same `idempotencyKey` again is the same refund.
   */
  async refund(
    actor: AuthContext,
    id: string,
    input: { idempotencyKey: string; amountPaise?: number; reason: string },
  ): Promise<OnlinePaymentView> {
    await this.mine(actor, id);
    let refundId: string;
    try {
      refundId = await this.tenantDb.run(async (trx) => {
        const seen = await trx
          .selectFrom('online_refunds')
          .select(['id', 'online_payment_id'])
          .where('idempotency_key', '=', input.idempotencyKey)
          .executeTakeFirst();
        if (seen) {
          if (seen.online_payment_id !== id)
            throw new ApiException(
              409,
              'REFUND_KEY_USED',
              'This refund was already asked for on another payment.',
            );
          return seen.id;
        }
        const row = await trx
          .selectFrom('online_payments')
          .selectAll()
          .where('id', '=', id)
          .forUpdate()
          .executeTakeFirstOrThrow();
        if (row.status !== 'succeeded' || !row.gateway_payment_id)
          throw new ApiException(
            409,
            'NOTHING_TO_REFUND',
            'Only a payment that went through can be refunded.',
          );
        const held = Number(
          (
            await trx
              .selectFrom('online_refunds')
              .select((eb) => eb.fn.sum('amount_paise').as('amount'))
              .where('online_payment_id', '=', id)
              .where('status', '!=', 'failed')
              .executeTakeFirst()
          )?.amount ?? 0,
        );
        const room = row.amount_paise - held;
        if (room <= 0)
          throw new ApiException(
            409,
            'NOTHING_TO_REFUND',
            'Everything paid here has been refunded, or is on its way back.',
          );
        const amount = input.amountPaise ?? room;
        if (amount > room)
          throw fieldError(
            'amountPaise',
            `At most ${rupees(room)} can be refunded on this payment.`,
          );
        const made = await trx
          .insertInto('online_refunds')
          .values({
            tenant_id: actor.tenantId,
            outlet_id: row.outlet_id,
            bill_id: row.bill_id,
            online_payment_id: id,
            amount_paise: amount,
            reason: input.reason,
            idempotency_key: input.idempotencyKey,
            created_by: actor.userId,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await this.bills.audit(trx, actor, 'online_refund.requested', {
          billId: row.bill_id,
          outletId: row.outlet_id,
          amountPaise: amount,
          reason: input.reason,
          full: amount === row.amount_paise,
        });
        return made.id;
      });
    } catch (error) {
      const pg = pgError(error);
      if (
        pg.code === '23505' &&
        pg.constraint === 'online_refunds_idempotency_key'
      )
        // The same request arrived twice at once: the other one made it.
        return this.view(actor.tenantId, id);
      throw error;
    }
    await this.pushRefund(actor.tenantId, refundId);
    return this.view(actor.tenantId, id);
  }

  /**
   * Asks the gateway to make a refund, or how one is doing. Our own id of
   * the refund is the key, so asking twice never refunds twice. A gateway
   * that does not answer leaves the refund waiting; it is asked again later.
   */
  private async pushRefund(tenantId: string, refundId: string): Promise<void> {
    const row = await this.platform.db
      .selectFrom('online_refunds')
      .innerJoin(
        'online_payments',
        'online_payments.id',
        'online_refunds.online_payment_id',
      )
      .selectAll('online_refunds')
      .select('online_payments.gateway_payment_id')
      .where('online_refunds.id', '=', refundId)
      .where('online_refunds.tenant_id', '=', tenantId)
      .executeTakeFirst();
    if (!row || row.status !== 'pending' || !row.gateway_payment_id) return;
    const keys = await this.keys(tenantId);
    if (!keys) return;
    let said: GatewayRefund;
    try {
      said = row.gateway_refund_id
        ? await this.gateway.fetchRefund(keys, row.gateway_refund_id)
        : await this.gateway.refund(keys, {
            paymentId: row.gateway_payment_id,
            amountPaise: row.amount_paise,
            key: row.id,
          });
    } catch (error) {
      this.logger.warn(
        `The gateway could not be asked about refund ${refundId}: ${error instanceof Error ? error.message : String(error)}`,
      );
      await this.platform.db
        .updateTable('online_refunds')
        .set({ last_checked_at: new Date() })
        .where('id', '=', refundId)
        .execute();
      return;
    }
    await this.applyRefund(tenantId, refundId, said);
  }

  private async applyRefund(
    tenantId: string,
    id: string,
    said: GatewayRefund,
    message?: GatewayMessage,
  ): Promise<WebhookResult> {
    return this.tenantDb.withTenant(tenantId, async (trx) => {
      const head = await trx
        .selectFrom('online_refunds')
        .select(['bill_id', 'online_payment_id'])
        .where('id', '=', id)
        .executeTakeFirstOrThrow();
      const eventId = message
        ? await this.remember(trx, tenantId, head.online_payment_id, message)
        : undefined;
      if (message && !eventId) return 'duplicate';
      const done = async (outcome: WebhookResult, note: string) => {
        if (eventId)
          await trx
            .updateTable('online_payment_events')
            .set({ result: note })
            .where('id', '=', eventId)
            .execute();
        return outcome;
      };
      const bill = await this.bills.lock(trx, head.bill_id);
      const row = await trx
        .selectFrom('online_refunds')
        .selectAll()
        .where('id', '=', id)
        .forUpdate()
        .executeTakeFirstOrThrow();
      // A refund that is finished stays as it is.
      if (row.status !== 'pending') return done('ignored', 'ignored_final');
      const now = new Date();
      const actor = this.actorOf(row);
      if (said.outcome === 'pending') {
        await trx
          .updateTable('online_refunds')
          .set({ gateway_refund_id: said.refundId, last_checked_at: now })
          .where('id', '=', id)
          .execute();
        return done('ignored', 'pending');
      }
      if (said.outcome === 'failed') {
        await trx
          .updateTable('online_refunds')
          .set({
            status: 'failed',
            gateway_refund_id: said.refundId,
            failure_reason: said.failureReason ?? 'The refund failed.',
            finished_at: now,
            last_checked_at: now,
          })
          .where('id', '=', id)
          .execute();
        await this.bills.audit(trx, actor, 'online_refund.failed', {
          billId: bill.id,
          outletId: bill.outlet_id,
          invoiceNumber: bill.invoice_number,
          amountPaise: row.amount_paise,
          reason: said.failureReason,
        });
        return done('applied', 'applied_failed');
      }
      const payment = await trx
        .selectFrom('online_payments')
        .select('payment_id')
        .where('id', '=', row.online_payment_id)
        .executeTakeFirstOrThrow();
      let billRefund: string | null = null;
      // Money that never went onto the bill (it arrived too late) comes off nothing.
      if (payment.payment_id) {
        const made = await trx
          .insertInto('refunds')
          .values({
            tenant_id: tenantId,
            outlet_id: bill.outlet_id,
            bill_id: bill.id,
            method: 'online',
            amount_paise: row.amount_paise,
            reason: row.reason,
            items: '[]',
            cash_session_id: null,
            idempotency_key: row.id,
            created_by: row.created_by,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        billRefund = made.id;
        const fresh = await trx
          .updateTable('bills')
          .set({ refunded_paise: bill.refunded_paise + row.amount_paise })
          .where('id', '=', bill.id)
          .returningAll()
          .executeTakeFirstOrThrow();
        await this.bills.audit(trx, actor, 'bill.refunded', {
          billId: bill.id,
          outletId: bill.outlet_id,
          invoiceNumber: bill.invoice_number,
          method: 'online',
          amountPaise: row.amount_paise,
          reason: row.reason,
          full: fresh.refunded_paise >= fresh.paid_paise,
        });
      }
      await trx
        .updateTable('online_refunds')
        .set({
          status: 'succeeded',
          gateway_refund_id: said.refundId,
          refund_id: billRefund,
          failure_reason: null,
          finished_at: now,
          last_checked_at: now,
        })
        .where('id', '=', id)
        .execute();
      return done('applied', 'applied_refunded');
    });
  }

  // ---------------------------------------------------------------- the regular check

  /**
   * Looks at every payment and refund still open: asks the gateway, and
   * closes payments whose time has run out. `only` keeps it to one
   * restaurant, which is what tests use.
   */
  async run(now = new Date(), only?: string): Promise<void> {
    const stale = new Date(now.getTime() - CHECK_AFTER_MS);
    let payments = this.platform.db
      .selectFrom('online_payments')
      .select(['id', 'tenant_id', 'gateway_order_id', 'expires_at'])
      .where('status', '=', 'pending')
      .where('gateway', '=', this.gateway.name)
      .where('created_at', '<=', stale)
      .where((eb) =>
        eb.or([
          eb('last_checked_at', 'is', null),
          eb('last_checked_at', '<=', stale),
        ]),
      )
      .orderBy('created_at')
      .limit(100);
    if (only) payments = payments.where('tenant_id', '=', only);
    for (const row of await payments.execute()) {
      try {
        await this.settle(row, undefined, now);
      } catch (error) {
        this.logger.error(
          `Checking online payment ${row.id} failed`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
    let refunds = this.platform.db
      .selectFrom('online_refunds')
      .select(['id', 'tenant_id'])
      .where('status', '=', 'pending')
      .where('created_at', '<=', stale)
      .where((eb) =>
        eb.or([
          eb('last_checked_at', 'is', null),
          eb('last_checked_at', '<=', stale),
        ]),
      )
      .orderBy('created_at')
      .limit(100);
    if (only) refunds = refunds.where('tenant_id', '=', only);
    for (const row of await refunds.execute()) {
      try {
        await this.pushRefund(row.tenant_id, row.id);
      } catch (error) {
        this.logger.error(
          `Checking online refund ${row.id} failed`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
  }
}
