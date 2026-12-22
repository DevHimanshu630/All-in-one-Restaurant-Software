import { Injectable } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException } from '../common/api-error.js';
import {
  type Paginated,
  paginated,
  toLimitOffset,
} from '../common/pagination.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import type { BaseUnit, Database } from '../database/types.js';
import { seesCosts } from '../inventory/documents.service.js';
import { LedgerService } from '../inventory/ledger.service.js';
import { fromMilli, milli, negate, qty } from '../inventory/quantity.js';
import { OutletAccessService } from '../outlets/outlet-access.service.js';
import { loadBook } from './recipe-book.js';
import type {
  CreateProductionInput,
  CreateSubstituteInput,
  PageQuery,
  StartSubstitutionInput,
} from './recipes.schemas.js';

type Trx = Transaction<Database>;

export interface Substitute {
  id: string;
  itemId: string;
  itemName: string;
  itemUnit: BaseUnit;
  substituteItemId: string;
  substituteName: string;
  substituteUnit: BaseUnit;
  ratio: number;
  priority: number;
  /** In use at the outlet asked about. */
  active: { id: string; since: string; endsAt: string | null } | null;
}

export interface SubstitutionRecord {
  id: string;
  itemName: string;
  substituteName: string;
  ratio: number;
  startedAt: string;
  startedBy: string | null;
  endsAt: string | null;
  endedAt: string | null;
  endedBy: string | null;
  note: string | null;
  active: boolean;
}

export interface Production {
  id: string;
  number: number;
  outletId: string;
  recipeId: string;
  itemId: string;
  itemName: string;
  baseUnit: BaseUnit;
  batches: number;
  expectedQuantity: number;
  quantity: number;
  costPaise: number | null;
  status: 'posted' | 'reversed';
  note: string | null;
  createdAt: string;
  createdBy: string | null;
  reversedAt: string | null;
  reversedBy: string | null;
  reverseReason: string | null;
  used?: { itemName: string; baseUnit: BaseUnit; quantity: number }[];
}

const notFound = (what: string) =>
  new ApiException(404, 'NOT_FOUND', `${what} not found.`);
const fieldError = (field: string, message: string) =>
  new ApiException(400, 'VALIDATION_FAILED', 'Request validation failed', [
    { field, message },
  ]);
const iso = (value: Date | null) => (value ? value.toISOString() : null);

/**
 * What the kitchen does to stock beyond selling: making preparations in
 * bulk, and using one ingredient in place of another.
 */
@Injectable()
export class KitchenStockService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly outletAccess: OutletAccessService,
    private readonly ledger: LedgerService,
  ) {}

  // --- Substitutes ------------------------------------------------------------

  async substitutes(
    actor: AuthContext,
    outletId?: string,
  ): Promise<Substitute[]> {
    return this.tenantDb.run(async (trx) => {
      if (outletId) {
        await this.outletAccess.assertIn(trx, actor, outletId);
        await this.closeExpired(trx, outletId);
      }
      const rows = await trx
        .selectFrom('item_substitutes as s')
        .innerJoin('inventory_items as i', 'i.id', 's.item_id')
        .innerJoin('inventory_items as x', 'x.id', 's.substitute_item_id')
        .select([
          's.id',
          's.item_id',
          's.substitute_item_id',
          's.ratio',
          's.priority',
          'i.name as item_name',
          'i.base_unit as item_unit',
          'x.name as substitute_name',
          'x.base_unit as substitute_unit',
        ])
        .orderBy('i.name')
        .orderBy('s.priority')
        .orderBy('x.name')
        .execute();
      const open = outletId
        ? await trx
            .selectFrom('outlet_substitutions')
            .select([
              'id',
              'item_id',
              'substitute_item_id',
              'started_at',
              'ends_at',
            ])
            .where('outlet_id', '=', outletId)
            .where('ended_at', 'is', null)
            .execute()
        : [];
      return rows.map((row) => {
        const active = open.find(
          (o) =>
            o.item_id === row.item_id &&
            o.substitute_item_id === row.substitute_item_id,
        );
        return {
          id: row.id,
          itemId: row.item_id,
          itemName: row.item_name,
          itemUnit: row.item_unit,
          substituteItemId: row.substitute_item_id,
          substituteName: row.substitute_name,
          substituteUnit: row.substitute_unit,
          ratio: Number(row.ratio),
          priority: row.priority,
          active: active
            ? {
                id: active.id,
                since: active.started_at.toISOString(),
                endsAt: iso(active.ends_at),
              }
            : null,
        };
      });
    });
  }

  async createSubstitute(
    actor: AuthContext,
    input: CreateSubstituteInput,
  ): Promise<{ id: string }> {
    return this.tenantDb.run(async (trx) => {
      if (input.itemId === input.substituteItemId) {
        throw fieldError(
          'substituteItemId',
          'Choose a different item as the substitute.',
        );
      }
      const item = await this.ledger.activeItem(trx, input.itemId);
      const substitute = await this.ledger.activeItem(
        trx,
        input.substituteItemId,
        'substituteItemId',
      );
      const existing = await trx
        .selectFrom('item_substitutes')
        .select('id')
        .where('item_id', '=', item.id)
        .where('substitute_item_id', '=', substitute.id)
        .executeTakeFirst();
      if (existing) {
        throw new ApiException(
          409,
          'SUBSTITUTE_EXISTS',
          `${substitute.name} is already a substitute for ${item.name}.`,
        );
      }
      const row = await trx
        .insertInto('item_substitutes')
        .values({
          tenant_id: actor.tenantId,
          item_id: item.id,
          substitute_item_id: substitute.id,
          ratio: input.ratio,
          priority: input.priority,
          created_by: actor.userId,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await this.ledger.audit(trx, actor, 'recipe.substitute_added', {
        item: item.name,
        substitute: substitute.name,
        ratio: input.ratio,
      });
      return row;
    });
  }

  async removeSubstitute(actor: AuthContext, id: string): Promise<void> {
    await this.tenantDb.run(async (trx) => {
      const row = await this.substitute(trx, id);
      const inUse = await trx
        .selectFrom('outlet_substitutions as o')
        .innerJoin('outlets as u', 'u.id', 'o.outlet_id')
        .select('u.name')
        .where('o.item_id', '=', row.item_id)
        .where('o.substitute_item_id', '=', row.substitute_item_id)
        .where('o.ended_at', 'is', null)
        .execute();
      if (inUse.length > 0) {
        throw new ApiException(
          409,
          'SUBSTITUTE_IN_USE',
          `This substitute is in use at ${inUse.map((o) => o.name).join(', ')}. Switch it off there first.`,
        );
      }
      await trx.deleteFrom('item_substitutes').where('id', '=', id).execute();
      await this.ledger.audit(trx, actor, 'recipe.substitute_removed', {
        item: row.item_name,
        substitute: row.substitute_name,
      });
    });
  }

  /** Starts using a substitute at one outlet. Other outlets are not touched. */
  async start(
    actor: AuthContext,
    outletId: string,
    input: StartSubstitutionInput,
  ): Promise<{ id: string }> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      const row = await this.substitute(trx, input.substituteId);
      const endsAt = input.endsAt ? new Date(input.endsAt) : null;
      if (endsAt && endsAt.getTime() <= Date.now()) {
        throw fieldError('endsAt', 'Choose a time in the future.');
      }
      await this.closeExpired(trx, outletId);
      const current = await trx
        .selectFrom('outlet_substitutions as o')
        .innerJoin('inventory_items as x', 'x.id', 'o.substitute_item_id')
        .select(['o.id', 'x.name'])
        .where('o.outlet_id', '=', outletId)
        .where('o.item_id', '=', row.item_id)
        .where('o.ended_at', 'is', null)
        .executeTakeFirst();
      if (current) {
        throw new ApiException(
          409,
          'SUBSTITUTION_ACTIVE',
          `${current.name} is already being used in place of ${row.item_name}. Switch it off first.`,
        );
      }
      const started = await trx
        .insertInto('outlet_substitutions')
        .values({
          tenant_id: actor.tenantId,
          outlet_id: outletId,
          item_id: row.item_id,
          substitute_item_id: row.substitute_item_id,
          ratio: row.ratio,
          started_by: actor.userId,
          ends_at: endsAt,
          note: input.note ?? null,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await this.costChanged(trx, actor.tenantId, outletId, row.item_id);
      await this.ledger.audit(trx, actor, 'recipe.substitution_started', {
        outletId,
        item: row.item_name,
        substitute: row.substitute_name,
        ratio: Number(row.ratio),
        endsAt: iso(endsAt),
      });
      return started;
    });
  }

  async end(
    actor: AuthContext,
    outletId: string,
    substitutionId: string,
  ): Promise<void> {
    await this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      const row = await trx
        .selectFrom('outlet_substitutions as o')
        .innerJoin('inventory_items as i', 'i.id', 'o.item_id')
        .innerJoin('inventory_items as x', 'x.id', 'o.substitute_item_id')
        .select([
          'o.id',
          'o.item_id',
          'o.ended_at',
          'i.name as item_name',
          'x.name as substitute_name',
        ])
        .where('o.id', '=', substitutionId)
        .where('o.outlet_id', '=', outletId)
        .forUpdate('o')
        .executeTakeFirst();
      if (!row) throw notFound('Substitution');
      if (row.ended_at) return;
      await trx
        .updateTable('outlet_substitutions')
        .set({ ended_at: sql`now()`, ended_by: actor.userId })
        .where('id', '=', substitutionId)
        .execute();
      await this.costChanged(trx, actor.tenantId, outletId, row.item_id);
      await this.ledger.audit(trx, actor, 'recipe.substitution_ended', {
        outletId,
        item: row.item_name,
        substitute: row.substitute_name,
      });
    });
  }

  async history(
    actor: AuthContext,
    outletId: string,
    query: PageQuery,
  ): Promise<Paginated<SubstitutionRecord>> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      await this.closeExpired(trx, outletId);
      const base = trx
        .selectFrom('outlet_substitutions as o')
        .where('o.outlet_id', '=', outletId);
      const total = await base
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .executeTakeFirstOrThrow();
      const { limit, offset } = toLimitOffset(query);
      const rows = await base
        .innerJoin('inventory_items as i', 'i.id', 'o.item_id')
        .innerJoin('inventory_items as x', 'x.id', 'o.substitute_item_id')
        .leftJoin('users as s', 's.id', 'o.started_by')
        .leftJoin('users as e', 'e.id', 'o.ended_by')
        .selectAll('o')
        .select([
          'i.name as item_name',
          'x.name as substitute_name',
          's.name as started_name',
          'e.name as ended_name',
        ])
        .orderBy('o.started_at', 'desc')
        .limit(limit)
        .offset(offset)
        .execute();
      return paginated(
        rows.map((row) => ({
          id: row.id,
          itemName: row.item_name,
          substituteName: row.substitute_name,
          ratio: Number(row.ratio),
          startedAt: row.started_at.toISOString(),
          startedBy: row.started_name,
          endsAt: iso(row.ends_at),
          endedAt: iso(row.ended_at),
          endedBy: row.ended_name,
          note: row.note,
          active: row.ended_at === null,
        })),
        Number(total.n),
        query,
      );
    });
  }

  /** A substitution whose time is up is ended at that time. */
  private async closeExpired(trx: Trx, outletId: string) {
    await trx
      .updateTable('outlet_substitutions')
      .set({ ended_at: sql`ends_at` })
      .where('outlet_id', '=', outletId)
      .where('ended_at', 'is', null)
      .where('ends_at', '<=', new Date())
      .execute();
  }

  private async costChanged(
    trx: Trx,
    tenantId: string,
    outletId: string,
    itemId: string,
  ) {
    await trx
      .insertInto('recipe_cost_queue')
      .values({
        tenant_id: tenantId,
        outlet_id: outletId,
        item_id: itemId,
        cause: 'recipe',
      })
      .execute();
  }

  private async substitute(trx: Trx, id: string) {
    const row = await trx
      .selectFrom('item_substitutes as s')
      .innerJoin('inventory_items as i', 'i.id', 's.item_id')
      .innerJoin('inventory_items as x', 'x.id', 's.substitute_item_id')
      .select([
        's.id',
        's.item_id',
        's.substitute_item_id',
        's.ratio',
        'i.name as item_name',
        'x.name as substitute_name',
      ])
      .where('s.id', '=', id)
      .executeTakeFirst();
    if (!row) throw notFound('Substitute');
    return row;
  }

  // --- Production -------------------------------------------------------------

  /**
   * Records that a preparation was made: its ingredients leave the stock and
   * the preparation enters it, at what the ingredients cost.
   */
  async produce(
    actor: AuthContext,
    outletId: string,
    input: CreateProductionInput,
  ): Promise<Production> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      const book = await loadBook(trx, outletId);
      const recipe = book.byId.get(input.recipeId);
      if (!recipe || recipe.kind !== 'preparation') {
        throw fieldError(
          'recipeId',
          'Choose a preparation whose recipe is in use.',
        );
      }
      if (recipe.made_to_order) {
        throw new ApiException(
          409,
          'PRODUCTION_NOT_STOCKED',
          `${recipe.name} is made to order: no stock of it is kept, so there is nothing to record.`,
        );
      }
      const item = await this.ledger.activeItem(trx, recipe.item_id!);
      const expected = fromMilli(
        Math.round(book.usable(recipe) * input.batches * 1000),
      );
      const output =
        input.quantity === undefined || input.quantity === null
          ? {
              base: expected,
              entered: {
                quantity: expected,
                unit: item.base_unit as string,
                packUnitId: null as string | null,
              },
            }
          : await this.ledger.measure(
              trx,
              item,
              input.quantity,
              input.unit ?? item.base_unit,
              'quantity',
            );
      if (milli(output.base) <= 0) {
        throw fieldError('quantity', 'Enter how much was made.');
      }
      const number = await this.ledger.nextNumber(
        trx,
        actor.tenantId,
        outletId,
        'production',
      );
      const production = await trx
        .insertInto('productions')
        .values({
          tenant_id: actor.tenantId,
          outlet_id: outletId,
          number,
          recipe_id: recipe.id,
          item_id: item.id,
          batches: input.batches,
          expected_quantity: expected,
          quantity: output.base,
          note: input.note ?? null,
          created_by: actor.userId,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const source = {
        type: 'production',
        id: production.id,
        ref: `Production ${number}`,
      };
      // What the recipe says goes in, whatever came out.
      const { needs } = book.explode(
        recipe,
        book.usable(recipe) * input.batches,
      );
      let cost = 0;
      for (const need of needs.sort((a, b) =>
        a.itemId.localeCompare(b.itemId),
      )) {
        const name = book.items.get(need.itemId)?.name ?? 'an ingredient';
        try {
          const made = await this.ledger.post(trx, actor, {
            outletId,
            itemId: need.itemId,
            type: 'production_out',
            quantity: negate(fromMilli(need.milli)),
            source,
            skipExpired: true,
            note: need.insteadOf
              ? `Instead of ${book.items.get(need.insteadOf)?.name ?? 'another item'}`
              : null,
          });
          for (const movement of made) cost -= Number(movement.value_paise);
        } catch (error) {
          if (
            error instanceof ApiException &&
            error.code === 'INSUFFICIENT_STOCK'
          ) {
            throw new ApiException(
              409,
              'INSUFFICIENT_STOCK',
              `There is not enough ${name} in stock to make this. ${error.message}`,
            );
          }
          throw error;
        }
      }
      await this.ledger.post(
        trx,
        actor,
        {
          outletId,
          itemId: item.id,
          type: 'production_in',
          quantity: output.base,
          unitCost: (cost / (milli(output.base) / 1000)).toFixed(6),
          newBatch: {
            batchNumber: input.batchNumber ?? `P${number}`,
            expiryOn: input.expiryOn ?? null,
          },
          source,
          entered: output.entered,
        },
        item,
      );
      await trx
        .updateTable('productions')
        .set({ cost_paise: Math.round(cost) })
        .where('id', '=', production.id)
        .execute();
      await this.ledger.audit(trx, actor, 'recipe.production_recorded', {
        outletId,
        productionId: production.id,
        number,
        item: item.name,
        batches: input.batches,
        quantity: qty(output.base),
      });
      return this.readProduction(trx, actor, production.id);
    });
  }

  /** A production is never edited: taking it back reverses its movements. */
  async reverse(
    actor: AuthContext,
    productionId: string,
    reason: string,
  ): Promise<Production> {
    return this.tenantDb.run(async (trx) => {
      const row = await trx
        .selectFrom('productions')
        .selectAll()
        .where('id', '=', productionId)
        .forUpdate()
        .executeTakeFirst();
      if (!row) throw notFound('Production');
      await this.outletAccess.assertIn(trx, actor, row.outlet_id);
      if (row.status === 'reversed') {
        throw new ApiException(
          409,
          'PRODUCTION_REVERSED',
          'This production was already taken back.',
        );
      }
      const movements = await this.ledger.movementsOf(
        trx,
        'production',
        productionId,
      );
      try {
        // The preparation leaves first, then its ingredients come back.
        await this.ledger.reverse(
          trx,
          actor,
          [...movements].sort(
            (a, b) => Number(b.quantity) - Number(a.quantity),
          ),
          reason,
        );
      } catch (error) {
        if (
          error instanceof ApiException &&
          ['INSUFFICIENT_STOCK', 'BATCH_INSUFFICIENT'].includes(error.code)
        ) {
          throw new ApiException(
            409,
            'PRODUCTION_USED',
            'Some of what was made has already been used, so this cannot be taken back. Correct the difference with a stock adjustment.',
          );
        }
        throw error;
      }
      await trx
        .updateTable('productions')
        .set({
          status: 'reversed',
          reversed_by: actor.userId,
          reversed_at: sql`now()`,
          reverse_reason: reason,
        })
        .where('id', '=', productionId)
        .execute();
      await this.ledger.audit(trx, actor, 'recipe.production_reversed', {
        outletId: row.outlet_id,
        productionId,
        number: row.number,
        reason,
      });
      return this.readProduction(trx, actor, productionId);
    });
  }

  async productions(
    actor: AuthContext,
    outletId: string,
    query: PageQuery,
  ): Promise<Paginated<Production>> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      const base = trx
        .selectFrom('productions')
        .where('outlet_id', '=', outletId);
      const total = await base
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .executeTakeFirstOrThrow();
      const { limit, offset } = toLimitOffset(query);
      const ids = await base
        .select('id')
        .orderBy('created_at', 'desc')
        .limit(limit)
        .offset(offset)
        .execute();
      const data: Production[] = [];
      for (const { id } of ids) {
        data.push(await this.readProduction(trx, actor, id, false));
      }
      return paginated(data, Number(total.n), query);
    });
  }

  async production(actor: AuthContext, id: string): Promise<Production> {
    return this.tenantDb.run(async (trx) => {
      const production = await this.readProduction(trx, actor, id);
      await this.outletAccess.assertIn(trx, actor, production.outletId);
      return production;
    });
  }

  private async readProduction(
    trx: Trx,
    actor: AuthContext,
    id: string,
    withUsed = true,
  ): Promise<Production> {
    const row = await trx
      .selectFrom('productions as p')
      .innerJoin('inventory_items as i', 'i.id', 'p.item_id')
      .leftJoin('users as c', 'c.id', 'p.created_by')
      .leftJoin('users as r', 'r.id', 'p.reversed_by')
      .selectAll('p')
      .select([
        'i.name as item_name',
        'i.base_unit',
        'c.name as created_name',
        'r.name as reversed_name',
      ])
      .where('p.id', '=', id)
      .executeTakeFirst();
    if (!row) throw notFound('Production');
    const used = withUsed
      ? await trx
          .selectFrom('stock_movements as m')
          .innerJoin('inventory_items as i', 'i.id', 'm.item_id')
          .select(['i.name', 'i.base_unit'])
          .select((eb) => eb.fn.sum<string>('m.quantity').as('quantity'))
          .where('m.source_type', '=', 'production')
          .where('m.source_id', '=', id)
          .where('m.type', '=', 'production_out')
          .where('m.reverses_id', 'is', null)
          .groupBy(['i.name', 'i.base_unit'])
          .orderBy('i.name')
          .execute()
      : undefined;
    return {
      id: row.id,
      number: row.number,
      outletId: row.outlet_id,
      recipeId: row.recipe_id,
      itemId: row.item_id,
      itemName: row.item_name,
      baseUnit: row.base_unit,
      batches: Number(row.batches),
      expectedQuantity: qty(row.expected_quantity),
      quantity: qty(row.quantity),
      costPaise: seesCosts(actor) ? Number(row.cost_paise) : null,
      status: row.status,
      note: row.note,
      createdAt: row.created_at.toISOString(),
      createdBy: row.created_name,
      reversedAt: iso(row.reversed_at),
      reversedBy: row.reversed_name,
      reverseReason: row.reverse_reason,
      used: used?.map((u) => ({
        itemName: u.name,
        baseUnit: u.base_unit,
        quantity: -qty(u.quantity),
      })),
    };
  }
}
