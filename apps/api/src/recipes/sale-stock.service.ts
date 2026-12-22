import { Injectable, Logger } from '@nestjs/common';
import { type Selectable, sql, type Transaction } from 'kysely';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException } from '../common/api-error.js';
import {
  type Paginated,
  paginated,
  toLimitOffset,
} from '../common/pagination.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import type { BillsTable, Database } from '../database/types.js';
import {
  DeductionsService,
  type Ingredient,
  type SaleLine,
} from '../inventory/deductions.service.js';
import { fromMilli } from '../inventory/quantity.js';
import { OutletAccessService } from '../outlets/outlet-access.service.js';
import { loadBook, type RecipeBook, type UsedRecipe } from './recipe-book.js';
import type { DeductionsQuery } from './recipes.schemas.js';

type Trx = Transaction<Database>;
type BillRow = Selectable<BillsTable>;

export interface DeductionView {
  id: string;
  status: 'pending' | 'done' | 'failed' | 'reversed' | 'no_recipe';
  billId: string;
  invoiceNumber: string | null;
  name: string | null;
  quantity: number | null;
  problem: string | null;
  attempts: number;
  createdAt: string;
}

interface SoldLine {
  itemId: string;
  variantId: string | null;
  quantity: number;
  modifiers: unknown;
}

/**
 * Turns what was sold into what leaves the stock. Billing calls `sold` when
 * a bill is issued and `cancelled` when it is cancelled; the stock itself is
 * changed a moment later by `DeductionsService`.
 */
@Injectable()
export class SaleStockService {
  private readonly logger = new Logger(SaleStockService.name);

  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly outletAccess: OutletAccessService,
    private readonly deductions: DeductionsService,
  ) {}

  /**
   * Notes the ingredients of every line of a bill that has just been
   * issued. Never stops the bill: whatever goes wrong here is logged and the
   * sale goes on.
   */
  async sold(
    trx: Trx,
    actor: { tenantId: string; userId: string | null },
    bill: BillRow,
  ): Promise<void> {
    await sql`savepoint sale_stock`.execute(trx);
    try {
      const book = await loadBook(trx, bill.outlet_id);
      // A restaurant that has written no recipes is not using this.
      if (book.empty) return;
      const lines = await trx
        .selectFrom('bill_lines')
        .select([
          'id',
          'item_id',
          'variant_id',
          'name',
          'variant_name',
          'quantity',
          'modifiers',
        ])
        .where('bill_id', '=', bill.id)
        .where('status', '=', 'active')
        .execute();
      const sale: SaleLine[] = lines.map((line) => ({
        billLineId: line.id,
        menuItemId: line.item_id,
        variantId: line.variant_id,
        name: line.variant_name
          ? `${line.name} (${line.variant_name})`
          : line.name,
        quantity: line.quantity,
        ...this.ingredients(book, {
          itemId: line.item_id,
          variantId: line.variant_id,
          quantity: line.quantity,
          modifiers: line.modifiers,
        }),
      }));
      await this.deductions.request(trx, actor, {
        outletId: bill.outlet_id,
        billId: bill.id,
        businessDate: bill.business_date,
        lines: sale,
      });
      await sql`release savepoint sale_stock`.execute(trx);
    } catch (error) {
      await sql`rollback to savepoint sale_stock`.execute(trx);
      this.logger.error(
        `Stock could not be noted for bill ${bill.id}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  /** Puts back what a bill took, once, when the bill is cancelled. */
  async cancelled(trx: Trx, billId: string): Promise<void> {
    await this.deductions.cancel(trx, billId);
  }

  /** What one sold line takes from stock: the dish and its add-ons. */
  private ingredients(
    book: RecipeBook,
    line: SoldLine,
  ): Pick<SaleLine, 'ingredients' | 'recipes' | 'noRecipe'> {
    const dish = book.dish(line.itemId, line.variantId);
    const totals = new Map<string, { milli: number; note: string | null }>();
    const used: UsedRecipe[] = [];
    const take = (recipe: NonNullable<typeof dish>) => {
      const result = book.explode(recipe, line.quantity);
      used.push(...result.used);
      for (const need of result.needs) {
        const note = need.insteadOf
          ? `Instead of ${book.items.get(need.insteadOf)?.name ?? 'another item'}`
          : null;
        const key = `${need.itemId}|${note ?? ''}`;
        const known = totals.get(key);
        if (known) known.milli += need.milli;
        else totals.set(key, { milli: need.milli, note });
      }
    };
    if (dish) take(dish);
    const chosen = Array.isArray(line.modifiers) ? line.modifiers : [];
    for (const modifier of chosen as { optionId?: string }[]) {
      const addon = modifier.optionId
        ? book.addon(modifier.optionId)
        : undefined;
      if (addon) take(addon);
    }
    const ingredients: Ingredient[] = [...totals.entries()].map(
      ([key, value]) => ({
        itemId: key.split('|')[0],
        quantity: fromMilli(value.milli),
        note: value.note,
      }),
    );
    return {
      ingredients,
      recipes: used.map((r) => ({
        id: r.id,
        lineageId: r.lineageId,
        version: r.version,
        name: r.name,
      })),
      noRecipe: !dish,
    };
  }

  /** Sales whose stock was not deducted: no recipe, or a failure. */
  async list(
    actor: AuthContext,
    outletId: string,
    query: DeductionsQuery,
  ): Promise<Paginated<DeductionView> & { counts: Record<string, number> }> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      const base = trx
        .selectFrom('stock_deductions as d')
        .where('d.outlet_id', '=', outletId)
        .where(
          'd.status',
          'in',
          query.status ? [query.status] : ['no_recipe', 'failed'],
        );
      const total = await base
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .executeTakeFirstOrThrow();
      const { limit, offset } = toLimitOffset(query);
      const rows = await base
        .leftJoin('bills as b', 'b.id', 'd.bill_id')
        .select([
          'd.id',
          'd.status',
          'd.bill_id',
          'd.name',
          'd.quantity',
          'd.last_error',
          'd.attempts',
          'd.created_at',
          'b.invoice_number',
        ])
        .orderBy('d.created_at', 'desc')
        .limit(limit)
        .offset(offset)
        .execute();
      const counted = await trx
        .selectFrom('stock_deductions')
        .select(['status', (eb) => eb.fn.countAll<string>().as('n')])
        .where('outlet_id', '=', outletId)
        .where('status', 'in', ['no_recipe', 'failed', 'pending'])
        .groupBy('status')
        .execute();
      return {
        ...paginated(
          rows.map((row) => ({
            id: row.id,
            status: row.status,
            billId: row.bill_id,
            invoiceNumber: row.invoice_number,
            name: row.name,
            quantity: row.quantity,
            problem: row.last_error,
            attempts: row.attempts,
            createdAt: row.created_at.toISOString(),
          })),
          Number(total.n),
          query,
        ),
        counts: Object.fromEntries(counted.map((c) => [c.status, Number(c.n)])),
      };
    });
  }

  /**
   * Tries the listed sales again with the recipes as they are now: the way
   * to deduct what was sold before a dish had its recipe.
   */
  async retry(
    actor: AuthContext,
    outletId: string,
    ids?: string[],
  ): Promise<{ retried: number; stillWithoutRecipe: number }> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      let query = trx
        .selectFrom('stock_deductions as d')
        .innerJoin('bill_lines as l', 'l.id', 'd.bill_line_id')
        .select([
          'd.id',
          'l.item_id',
          'l.variant_id',
          'l.quantity',
          'l.modifiers',
        ])
        .where('d.outlet_id', '=', outletId)
        .where('d.status', 'in', ['no_recipe', 'failed']);
      if (ids) {
        if (ids.length === 0) return { retried: 0, stillWithoutRecipe: 0 };
        query = query.where('d.id', 'in', ids);
      }
      const rows = await query.limit(2000).execute();
      if (ids && rows.length === 0) {
        throw new ApiException(404, 'NOT_FOUND', 'Deduction not found.');
      }
      const book = await loadBook(trx, outletId);
      let retried = 0;
      let without = 0;
      for (const row of rows) {
        const line = this.ingredients(book, {
          itemId: row.item_id,
          variantId: row.variant_id,
          quantity: row.quantity,
          modifiers: row.modifiers,
        });
        if (line.ingredients.length === 0) {
          without++;
          continue;
        }
        await this.deductions.retry(trx, row.id, line);
        retried++;
      }
      return { retried, stillWithoutRecipe: without };
    });
  }
}
