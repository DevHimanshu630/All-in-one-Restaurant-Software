import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ApiException } from '../common/api-error.js';
import { PlatformDbService } from '../database/platform-db.service.js';
import { MonitoringService } from '../platform/monitoring.service.js';
import {
  type GatewayEvent,
  PAYMENT_PROVIDER,
  type PaymentProvider,
  TestProvider,
} from './payment-providers.js';
import {
  type Actor,
  SubscriptionLifecycleService,
  SYSTEM,
} from './subscription-lifecycle.service.js';

export interface Checkout {
  invoiceId: string;
  invoiceNumber: string;
  amountPaise: number;
  /** `none` means: pay by bank transfer or UPI and the platform team records it. */
  provider: string;
  online: boolean;
  /** What the browser needs to open the payment page. */
  checkout: Record<string, string | number> | null;
}

export type WebhookOutcome =
  | 'bad_signature'
  | 'duplicate'
  | 'unknown_order'
  | 'paid'
  | 'failed'
  | 'amount_mismatch'
  | 'already_paid';

/**
 * Money coming in for subscriptions.
 *
 * The one rule: a subscription is given only when this server itself knows
 * the money arrived. That is either a message from the gateway whose
 * signature checks out, or a platform user recording a payment by hand.
 * Nothing the browser says can do it.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger('Payments');

  constructor(
    private readonly platform: PlatformDbService,
    private readonly lifecycle: SubscriptionLifecycleService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @Optional() private readonly monitoring?: MonitoringService,
  ) {}

  get providerName(): string {
    return this.provider.name;
  }
  get online(): boolean {
    return this.provider.online;
  }

  /** Opens a payment for an unpaid invoice of this restaurant. */
  async start(tenantId: string, invoiceId: string): Promise<Checkout> {
    const db = this.platform.db;
    const invoice = await db
      .selectFrom('subscription_invoices')
      .select(['id', 'number', 'total_paise', 'status'])
      .where('id', '=', invoiceId)
      .where('tenant_id', '=', tenantId)
      .executeTakeFirst();
    if (!invoice)
      throw new ApiException(404, 'NOT_FOUND', 'Invoice not found.');
    if (invoice.status !== 'issued')
      throw new ApiException(
        409,
        invoice.status === 'paid' ? 'INVOICE_ALREADY_PAID' : 'INVOICE_VOID',
        invoice.status === 'paid'
          ? 'This invoice is already paid.'
          : 'This invoice is no longer to be paid. Start again from the subscription page.',
      );
    const base = {
      invoiceId: invoice.id,
      invoiceNumber: invoice.number,
      amountPaise: invoice.total_paise,
      provider: this.provider.name,
      online: this.provider.online,
    };
    if (!this.provider.online) return { ...base, checkout: null };

    const started = Date.now();
    let order;
    try {
      order = await this.provider.createOrder({
        invoiceId: invoice.id,
        invoiceNumber: invoice.number,
        amountPaise: invoice.total_paise,
      });
      await this.monitoring?.integration('payments', true, {
        durationMs: Date.now() - started,
      });
    } catch (error) {
      await this.monitoring?.integration('payments', false, {
        error,
        durationMs: Date.now() - started,
      });
      throw new ApiException(
        503,
        'PAYMENT_UNAVAILABLE',
        'The payment service is not answering. Please try again in a few minutes.',
      );
    }
    await db
      .insertInto('subscription_payments')
      .values({
        tenant_id: tenantId,
        invoice_id: invoice.id,
        amount_paise: invoice.total_paise,
        provider: this.provider.name,
        provider_order_id: order.orderId,
      })
      .execute();
    return { ...base, checkout: order.checkout };
  }

  /**
   * A message from the gateway. Its signature is checked first; a message
   * that fails is written down and ignored. The same message arriving twice
   * is handled once.
   */
  async webhook(
    rawBody: string,
    signature: string | undefined,
  ): Promise<WebhookOutcome> {
    const db = this.platform.db;
    const event = this.provider.readWebhook(rawBody, signature);
    if (!event) {
      // No id can be trusted, so the message is known by its own fingerprint.
      const fingerprint = createHash('sha256').update(rawBody).digest('hex');
      await db
        .insertInto('payment_webhook_events')
        .values({
          provider: this.provider.name,
          event_id: `rejected:${fingerprint}`,
          signature_ok: false,
          outcome: 'bad_signature',
        })
        .onConflict((oc) => oc.doNothing())
        .execute();
      this.logger.warn('A payment message with a wrong signature was rejected');
      await this.monitoring?.integration('payments', false, {
        error: 'A message with a wrong signature was rejected',
      });
      return 'bad_signature';
    }
    const outcome = await this.confirm(event);
    this.logger.log({
      message: 'Payment message handled',
      outcome,
      type: event.type,
    });
    return outcome;
  }

  private async confirm(event: GatewayEvent): Promise<WebhookOutcome> {
    const paid = await this.platform.db.transaction().execute(async (trx) => {
      const fresh = await trx
        .insertInto('payment_webhook_events')
        .values({
          provider: this.provider.name,
          event_id: event.id,
          event_type: event.type,
          signature_ok: true,
        })
        .onConflict((oc) => oc.doNothing())
        .returning('id')
        .executeTakeFirst();
      if (!fresh) return { outcome: 'duplicate' as const };
      const done = async (outcome: WebhookOutcome) => {
        await trx
          .updateTable('payment_webhook_events')
          .set({ outcome })
          .where('id', '=', fresh.id)
          .execute();
        return { outcome };
      };

      const payment = await trx
        .selectFrom('subscription_payments')
        .selectAll()
        .where('provider', '=', this.provider.name)
        .where('provider_order_id', '=', event.orderId)
        .forUpdate()
        .executeTakeFirst();
      if (!payment) return done('unknown_order');
      // A second, different message about a payment that is already settled.
      if (payment.status === 'succeeded') return done('already_paid');

      if (event.outcome === 'failed') {
        await trx
          .updateTable('subscription_payments')
          .set({
            status: 'failed',
            method: event.method,
            provider_payment_id: event.paymentId,
            failure_reason: (
              event.failureReason ?? 'The payment did not go through'
            ).slice(0, 300),
          })
          .where('id', '=', payment.id)
          .execute();
        await this.lifecycle.record(trx, {
          tenantId: payment.tenant_id,
          type: 'payment_failed',
          actor: SYSTEM,
          detail: { reason: event.failureReason },
        });
        return done('failed');
      }

      const invoice = await trx
        .selectFrom('subscription_invoices')
        .selectAll()
        .where('id', '=', payment.invoice_id)
        .forUpdate()
        .executeTakeFirstOrThrow();
      // Money arrived, but not what the invoice asks, or for an invoice that
      // is no longer open. A person must look at it; nothing is activated.
      if (
        event.amountPaise !== invoice.total_paise ||
        invoice.status !== 'issued'
      ) {
        await trx
          .updateTable('subscription_payments')
          .set({
            status: 'review',
            amount_paise: event.amountPaise,
            method: event.method,
            provider_payment_id: event.paymentId,
            confirmed_at: new Date(),
            failure_reason:
              invoice.status !== 'issued'
                ? `Paid for an invoice that is ${invoice.status}`
                : `Paid ${event.amountPaise} paise for an invoice of ${invoice.total_paise} paise`,
          })
          .where('id', '=', payment.id)
          .execute();
        await this.lifecycle.record(trx, {
          tenantId: payment.tenant_id,
          type: 'payment_needs_review',
          actor: SYSTEM,
          detail: { invoice: invoice.number },
        });
        return done(
          invoice.status === 'issued' ? 'amount_mismatch' : 'already_paid',
        );
      }

      await trx
        .updateTable('subscription_payments')
        .set({
          status: 'succeeded',
          method: event.method,
          provider_payment_id: event.paymentId,
          confirmed_at: new Date(),
        })
        .where('id', '=', payment.id)
        .execute();
      await trx
        .updateTable('subscription_invoices')
        .set({ status: 'paid', paid_at: new Date() })
        .where('id', '=', invoice.id)
        .execute();
      await this.lifecycle.applyPaidInvoice(trx, invoice, SYSTEM);
      return { ...(await done('paid')), invoice };
    });
    if ('invoice' in paid && paid.invoice)
      await this.lifecycle.afterPayment(paid.invoice);
    return paid.outcome;
  }

  /**
   * A payment that did not come through the gateway: a bank transfer, a UPI
   * payment to the company, a cheque. A platform user records it, with how it
   * was paid and a reference, and the invoice is settled.
   */
  async recordManual(
    actor: Actor,
    payment: {
      tenantId: string;
      invoiceId: string;
      method: string;
      reference: string | null;
      note: string;
      recordedBy: string;
    },
  ): Promise<void> {
    const invoice = await this.platform.db
      .transaction()
      .execute(async (trx) => {
        const row = await trx
          .selectFrom('subscription_invoices')
          .selectAll()
          .where('id', '=', payment.invoiceId)
          .where('tenant_id', '=', payment.tenantId)
          .forUpdate()
          .executeTakeFirst();
        if (!row)
          throw new ApiException(404, 'NOT_FOUND', 'Invoice not found.');
        if (row.status !== 'issued')
          throw new ApiException(
            409,
            row.status === 'paid' ? 'INVOICE_ALREADY_PAID' : 'INVOICE_VOID',
            row.status === 'paid'
              ? 'This invoice is already paid.'
              : 'This invoice is void.',
          );
        await trx
          .insertInto('subscription_payments')
          .values({
            tenant_id: payment.tenantId,
            invoice_id: row.id,
            amount_paise: row.total_paise,
            method: payment.method,
            provider: 'manual',
            provider_payment_id: payment.reference,
            status: 'succeeded',
            recorded_by: payment.recordedBy,
            note: payment.note,
            confirmed_at: new Date(),
          })
          .execute();
        await trx
          .updateTable('subscription_invoices')
          .set({ status: 'paid', paid_at: new Date() })
          .where('id', '=', row.id)
          .execute();
        await this.lifecycle.applyPaidInvoice(trx, row, actor);
        return row;
      });
    await this.lifecycle.afterPayment(invoice);
  }

  /**
   * The test gateway only: plays the part of the gateway for an order this
   * restaurant opened, and sends the server the message a real gateway would.
   * The message goes through the same signature check as any other.
   */
  async simulate(
    tenantId: string,
    orderId: string,
    outcome: 'success' | 'failure' | 'wrong_amount',
  ): Promise<WebhookOutcome> {
    if (!(this.provider instanceof TestProvider))
      throw new ApiException(404, 'NOT_FOUND', 'Not available.');
    const payment = await this.platform.db
      .selectFrom('subscription_payments')
      .select(['amount_paise'])
      .where('tenant_id', '=', tenantId)
      .where('provider', '=', 'test')
      .where('provider_order_id', '=', orderId)
      .executeTakeFirst();
    if (!payment)
      throw new ApiException(404, 'NOT_FOUND', 'Payment not found.');
    const message = this.provider.message({
      orderId,
      paymentId: `test_pay_${orderId.slice(-12)}`,
      amountPaise:
        outcome === 'wrong_amount'
          ? payment.amount_paise - 100
          : payment.amount_paise,
      outcome: outcome === 'failure' ? 'failed' : 'succeeded',
      method: 'upi',
      failureReason:
        outcome === 'failure' ? 'The test payment was declined' : null,
    });
    return this.webhook(message.rawBody, message.signature);
  }
}
