import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import { ApiException } from '../common/api-error.js';
import { PlatformDbService } from '../database/platform-db.service.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import type { Database } from '../database/types.js';
import { type Actor, LedgerService } from './ledger.service.js';
import { milli, negate } from './quantity.js';

type Trx = Transaction<Database>;

export interface Ingredient {
  itemId: string;
  /** In the item's base unit. */
  quantity: string;
}
export interface SaleLine {
  /** The order line that was sold. Each one is deducted once. */
  orderItemId: string;
  ingredients: Ingredient[];
}

const MAX_ATTEMPTS = 5;
const EVERY_MS = 5000;

/**
 * Takes ingredients out of stock for what was sold.
 *
 * Billing only writes down what should be deducted (`request`), in its own
 * transaction, which is quick and cannot fail for a stock reason. The stock
 * is changed a moment later by `process`, which runs on a timer, tries again
 * when something goes wrong and never deducts the same order line twice.
 */
@Injectable()
export class DeductionsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DeductionsService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly platform: PlatformDbService,
    private readonly tenantDb: TenantDbService,
    private readonly ledger: LedgerService,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.tick(), EVERY_MS);
    // Waiting work must not keep the process alive on shutdown.
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.process();
    } catch (error) {
      this.logger.error('Stock deductions could not be processed', error);
    } finally {
      this.running = false;
    }
  }

  /**
   * Notes what to deduct for a sale. Call it in the transaction that
   * completes the sale. Asking again for the same order line does nothing.
   */
  async request(
    trx: Trx,
    actor: Actor,
    sale: { outletId: string; orderId: string; lines: SaleLine[] },
  ): Promise<void> {
    const lines = sale.lines.filter((line) => line.ingredients.length > 0);
    if (lines.length === 0) return;
    await trx
      .insertInto('stock_deductions')
      .values(
        lines.map((line) => ({
          tenant_id: actor.tenantId,
          outlet_id: sale.outletId,
          order_id: sale.orderId,
          order_item_id: line.orderItemId,
          ingredients: JSON.stringify(line.ingredients),
          created_by: actor.userId,
        })),
      )
      .onConflict((oc) => oc.column('order_item_id').doNothing())
      .execute();
  }

  /** Puts the ingredients back when a sale is cancelled or refunded. */
  async cancel(trx: Trx, orderItemIds: string[]): Promise<void> {
    if (orderItemIds.length === 0) return;
    // Not deducted yet: there is nothing to put back.
    await trx
      .updateTable('stock_deductions')
      .set({ status: 'reversed', reversed_at: sql`now()` })
      .where('order_item_id', 'in', orderItemIds)
      .where('status', 'in', ['pending', 'failed'])
      .execute();
    await trx
      .updateTable('stock_deductions')
      .set({ reverse_requested: true })
      .where('order_item_id', 'in', orderItemIds)
      .where('status', '=', 'done')
      .execute();
  }

  /** Does the waiting work. Returns how many deductions it handled. */
  async process(limit = 50): Promise<number> {
    const waiting = await this.platform.db
      .selectFrom('stock_deductions')
      .select(['id', 'tenant_id'])
      .where((eb) =>
        eb.or([
          eb('status', '=', 'pending'),
          eb.and([
            eb('status', '=', 'done'),
            eb('reverse_requested', '=', true),
          ]),
        ]),
      )
      .orderBy('created_at')
      .limit(limit)
      .execute();
    let handled = 0;
    for (const job of waiting) {
      try {
        if (await this.one(job.tenant_id, job.id)) handled++;
      } catch (error) {
        const message =
          error instanceof ApiException
            ? (error.details?.[0]?.message ?? error.message)
            : error instanceof Error
              ? error.message
              : String(error);
        this.logger.warn(`Stock deduction ${job.id} failed: ${message}`);
        // In its own transaction: the failed one was rolled back.
        await this.tenantDb.withTenant(job.tenant_id, (trx) =>
          trx
            .updateTable('stock_deductions')
            .set({
              attempts: sql<number>`attempts + 1`,
              last_error: message.slice(0, 500),
              // After a few tries it waits for a person instead of looping.
              status: sql<
                'pending' | 'failed'
              >`case when attempts + 1 >= ${MAX_ATTEMPTS} and status = 'pending' then 'failed' else status end`,
              reverse_requested: sql<boolean>`case when attempts + 1 >= ${MAX_ATTEMPTS} then false else reverse_requested end`,
            })
            .where('id', '=', job.id)
            .execute(),
        );
      }
    }
    return handled;
  }

  private one(tenantId: string, id: string): Promise<boolean> {
    return this.tenantDb.withTenant(tenantId, async (trx) => {
      // Another server may be working on the same row: leave it to that one.
      const job = await trx
        .selectFrom('stock_deductions')
        .selectAll()
        .where('id', '=', id)
        .forUpdate()
        .skipLocked()
        .executeTakeFirst();
      if (!job) return false;
      const actor: Actor = { tenantId, userId: job.created_by };
      const source = {
        type: 'order',
        id: job.order_id,
        lineId: job.order_item_id,
        ref: 'Sale',
      };
      if (job.status === 'pending') {
        const ingredients = job.ingredients as Ingredient[];
        // Always in the same order, so two sales of the same dishes never wait on each other.
        for (const ingredient of [...ingredients].sort((a, b) =>
          a.itemId.localeCompare(b.itemId),
        )) {
          if (milli(ingredient.quantity) <= 0) continue;
          await this.ledger.post(trx, actor, {
            outletId: job.outlet_id,
            itemId: ingredient.itemId,
            type: 'sale',
            quantity: negate(ingredient.quantity),
            source,
            // The dish was sold, whatever the stock screen says.
            allowNegative: true,
            skipExpired: true,
          });
        }
        await trx
          .updateTable('stock_deductions')
          .set({ status: 'done', processed_at: sql`now()`, last_error: null })
          .where('id', '=', id)
          .execute();
        return true;
      }
      if (job.status === 'done' && job.reverse_requested) {
        const movements = await trx
          .selectFrom('stock_movements')
          .selectAll()
          .where('source_type', '=', 'order')
          .where('source_line_id', '=', job.order_item_id)
          .where('reverses_id', 'is', null)
          .orderBy('seq')
          .execute();
        await this.ledger.reverse(
          trx,
          actor,
          movements,
          'Sale cancelled',
          true,
        );
        await trx
          .updateTable('stock_deductions')
          .set({
            status: 'reversed',
            reverse_requested: false,
            reversed_at: sql`now()`,
          })
          .where('id', '=', id)
          .execute();
        return true;
      }
      return false;
    });
  }
}
