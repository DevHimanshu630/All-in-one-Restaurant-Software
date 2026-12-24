import { Injectable, Optional } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException } from '../common/api-error.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import { OutletSettingsService } from '../outlets/outlet-settings.service.js';
import type { Bill, PaymentInput } from './bills.schemas.js';
import { BillsService } from './bills.service.js';
import { CashRegisterService } from './cash-register.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';

const fieldError = (field: string, message: string) =>
  new ApiException(400, 'VALIDATION_FAILED', 'Request validation failed', [
    { field, message },
  ]);
const METHOD_WORDS = { cash: 'cash', card: 'card', upi: 'UPI' } as const;
const pgError = (error: unknown) =>
  (error ?? {}) as { code?: string; constraint?: string };

/** Money received against a bill: cash, card or UPI, in one part or several. */
@Injectable()
export class PaymentsService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly outletSettings: OutletSettingsService,
    private readonly bills: BillsService,
    private readonly cashRegister: CashRegisterService,
    // Absent in tests that put the app together without customer messages.
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  /**
   * Records one part of a bill's payment. A draft is issued first, in the
   * same step. Sending the same `idempotencyKey` again (a double click, a
   * retry after a lost reply) returns the bill as it is and records nothing.
   */
  async pay(
    actor: AuthContext,
    billId: string,
    input: PaymentInput,
  ): Promise<Bill> {
    const header = await this.tenantDb.run((trx) =>
      this.bills.find(trx, actor, billId),
    );
    const { settings } = await this.outletSettings.getSettings(
      header.outlet_id,
    );
    if (!settings.paymentMethods.includes(input.method)) {
      throw fieldError(
        'method',
        `This outlet does not take ${METHOD_WORDS[input.method]} payments.`,
      );
    }
    const context = await this.bills.issueContext(header.outlet_id);
    const repeat = async () => {
      const again = await this.repeated(actor, billId, input.idempotencyKey);
      if (again) return again;
      throw new ApiException(
        409,
        'PAYMENT_KEY_USED',
        'This payment was already recorded on another bill.',
      );
    };

    try {
      const paid = await this.bills.issuing(() =>
        this.tenantDb.run(async (trx) => {
          let bill = await this.bills.lock(trx, billId);
          const seen = await trx
            .selectFrom('payments')
            .select('bill_id')
            .where('idempotency_key', '=', input.idempotencyKey)
            .executeTakeFirst();
          if (seen) {
            if (seen.bill_id !== billId) {
              throw new ApiException(
                409,
                'PAYMENT_KEY_USED',
                'This payment was already recorded on another bill.',
              );
            }
            return this.bills.toBill(trx, bill);
          }
          if (bill.status === 'draft') {
            bill = await this.bills.issue(trx, actor, bill, context);
          }
          if (bill.status === 'cancelled') {
            throw new ApiException(
              409,
              'BILL_CANCELLED',
              'This bill was cancelled and cannot be paid.',
            );
          }
          const due = bill.total_paise - bill.paid_paise;
          if (bill.status === 'paid' || due <= 0) {
            throw new ApiException(
              409,
              'BILL_PAID',
              'This bill is already paid.',
            );
          }

          let amount: number;
          let tendered: number | null = null;
          let sessionId: string | null = null;
          if (input.method === 'cash') {
            tendered = input.tenderedPaise as number;
            // Cash over what is due comes back as change, so only the due amount is applied.
            amount = Math.min(input.amountPaise ?? due, due);
            if (tendered < amount) {
              // Less cash than the amount: it is a part payment of what was handed over.
              if (input.amountPaise !== undefined) {
                throw fieldError(
                  'tenderedPaise',
                  'The cash received is less than the amount.',
                );
              }
              amount = tendered;
            }
            const session = await this.cashRegister.openSession(
              trx,
              bill.outlet_id,
              true,
            );
            if (!session) {
              throw new ApiException(
                409,
                'CASH_REGISTER_CLOSED',
                'Open the cash register before taking cash.',
              );
            }
            sessionId = session.id;
          } else {
            amount = input.amountPaise as number;
            if (amount > due) {
              throw fieldError(
                'amountPaise',
                'Enter no more than what is still to be paid.',
              );
            }
          }

          await trx
            .insertInto('payments')
            .values({
              tenant_id: actor.tenantId,
              outlet_id: bill.outlet_id,
              bill_id: bill.id,
              method: input.method,
              amount_paise: amount,
              tendered_paise: tendered,
              change_paise: tendered === null ? 0 : tendered - amount,
              reference: input.reference ?? null,
              card_last4: input.cardLast4 ?? null,
              cash_session_id: sessionId,
              idempotency_key: input.idempotencyKey,
              created_by: actor.userId,
            })
            .execute();
          const paid = bill.paid_paise + amount;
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
          }
          await this.bills.audit(trx, actor, 'bill.payment_recorded', {
            billId: bill.id,
            outletId: bill.outlet_id,
            invoiceNumber: bill.invoice_number,
            method: input.method,
            amountPaise: amount,
            reference: input.reference ?? null,
            paidInFull: fresh.status === 'paid',
          });
          return this.bills.toBill(trx, fresh);
        }),
      );
      // The receipt goes out in the background. It can never fail the payment.
      if (paid.status === 'paid')
        void this.notifications?.billPaid(actor.tenantId, billId);
      return paid;
    } catch (error) {
      const pg = pgError(error);
      if (pg.code === '23505' && pg.constraint === 'payments_idempotency_key') {
        // The same request arrived twice at once: the other one recorded it.
        return repeat();
      }
      if (
        pg.code === '23505' &&
        pg.constraint === 'payments_outlet_reference_key'
      ) {
        throw fieldError(
          'reference',
          'This reference number is already on another payment at this outlet.',
        );
      }
      throw error;
    }
  }

  private async repeated(
    actor: AuthContext,
    billId: string,
    key: string,
  ): Promise<Bill | undefined> {
    return this.tenantDb.run(async (trx) => {
      const seen = await trx
        .selectFrom('payments')
        .select('bill_id')
        .where('idempotency_key', '=', key)
        .executeTakeFirst();
      if (seen?.bill_id !== billId) return undefined;
      return this.bills.toBill(trx, await this.bills.find(trx, actor, billId));
    });
  }
}
