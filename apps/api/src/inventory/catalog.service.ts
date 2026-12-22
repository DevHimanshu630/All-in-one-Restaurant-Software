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
import type {
  Category,
  CreateCategoryInput,
  CreateItemInput,
  CreateReasonInput,
  Item,
  ItemsQuery,
  PackUnit,
  PackUnitInput,
  UnitOption,
  UpdateCategoryInput,
  UpdateItemInput,
  UpdatePackUnitInput,
  UpdateReasonInput,
  WastageReason,
} from './inventory.schemas.js';
import { type ItemRow, LedgerService } from './ledger.service.js';
import { qty, STANDARD_UNITS, standardUnit, toBase } from './quantity.js';

type Trx = Transaction<Database>;

const DEFAULT_REASONS: { name: string; key: string | null }[] = [
  { name: 'Spoiled', key: null },
  { name: 'Expired', key: 'expired' },
  { name: 'Spilled', key: null },
  { name: 'Damaged', key: null },
  { name: 'Preparation waste', key: null },
  { name: 'Short received in transfer', key: 'transfer_shortage' },
  { name: 'Other', key: null },
];

const notFound = (what: string) =>
  new ApiException(404, 'NOT_FOUND', `${what} not found.`);
const fieldError = (field: string, message: string) =>
  new ApiException(400, 'VALIDATION_FAILED', 'Request validation failed', [
    { field, message },
  ]);
const taken = (code: string, field: string, message: string) =>
  new ApiException(409, code, message, [{ field, message }]);
const pg = (error: unknown) =>
  (error ?? {}) as { code?: string; constraint?: string };

/** What the restaurant stocks: categories, items, packs and wastage reasons. Shared by all its outlets. */
@Injectable()
export class CatalogService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly ledger: LedgerService,
  ) {}

  /** Every open outlet of the restaurant: where a transfer can be sent. */
  outlets(): Promise<{ id: string; name: string }[]> {
    return this.tenantDb.run((trx) =>
      trx
        .selectFrom('outlets')
        .select(['id', 'name'])
        .where('status', '=', 'active')
        .orderBy('name')
        .execute(),
    );
  }

  // --- Categories -----------------------------------------------------------

  categories(): Promise<Category[]> {
    return this.tenantDb.run((trx) => this.listCategories(trx));
  }

  private async listCategories(trx: Trx): Promise<Category[]> {
    const rows = await trx
      .selectFrom('inventory_categories as c')
      .leftJoin('inventory_categories as p', 'p.id', 'c.parent_id')
      .select((eb) => [
        'c.id',
        'c.name',
        'c.parent_id',
        'c.status',
        'p.name as parent_name',
        eb
          .selectFrom('inventory_items')
          .select(eb.fn.countAll<string>().as('n'))
          .whereRef('inventory_items.category_id', '=', 'c.id')
          .as('items'),
      ])
      .orderBy(sql`coalesce(p.name, c.name)`)
      .orderBy(sql`c.parent_id is not null`)
      .orderBy('c.name')
      .execute();
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      parentId: row.parent_id,
      parentName: row.parent_name,
      status: row.status,
      itemCount: Number(row.items ?? 0),
    }));
  }

  async createCategory(
    actor: AuthContext,
    input: CreateCategoryInput,
  ): Promise<Category> {
    return this.tenantDb.run(async (trx) => {
      if (input.parentId) await this.parent(trx, input.parentId);
      const row = await this.uniqueCategory(() =>
        trx
          .insertInto('inventory_categories')
          .values({
            tenant_id: actor.tenantId,
            name: input.name,
            parent_id: input.parentId ?? null,
          })
          .returning('id')
          .executeTakeFirstOrThrow(),
      );
      await this.ledger.audit(trx, actor, 'inventory.category_created', {
        categoryId: row.id,
        name: input.name,
      });
      return this.category(trx, row.id);
    });
  }

  async updateCategory(
    actor: AuthContext,
    categoryId: string,
    input: UpdateCategoryInput,
  ): Promise<Category> {
    return this.tenantDb.run(async (trx) => {
      const before = await this.category(trx, categoryId);
      if (input.parentId) {
        if (input.parentId === categoryId) {
          throw fieldError('parentId', 'A category cannot be under itself.');
        }
        await this.parent(trx, input.parentId);
        const children = await trx
          .selectFrom('inventory_categories')
          .select('id')
          .where('parent_id', '=', categoryId)
          .limit(1)
          .executeTakeFirst();
        if (children) {
          throw fieldError(
            'parentId',
            'This category has categories under it, so it cannot go under another.',
          );
        }
      }
      await this.uniqueCategory(() =>
        trx
          .updateTable('inventory_categories')
          .set({
            name: input.name,
            parent_id: input.parentId,
            status: input.status,
          })
          .where('id', '=', categoryId)
          .execute(),
      );
      const after = await this.category(trx, categoryId);
      await this.ledger.audit(trx, actor, 'inventory.category_updated', {
        categoryId,
        name: after.name,
        from: { name: before.name, status: before.status },
        to: { name: after.name, status: after.status },
      });
      return after;
    });
  }

  async deleteCategory(actor: AuthContext, categoryId: string): Promise<void> {
    await this.tenantDb.run(async (trx) => {
      const category = await this.category(trx, categoryId);
      const child = await trx
        .selectFrom('inventory_categories')
        .select('id')
        .where('parent_id', '=', categoryId)
        .limit(1)
        .executeTakeFirst();
      if (category.itemCount > 0 || child) {
        throw new ApiException(
          409,
          'CATEGORY_IN_USE',
          category.itemCount > 0
            ? 'This category has items, so it cannot be deleted. Switch it off instead.'
            : 'This category has categories under it, so it cannot be deleted.',
        );
      }
      try {
        await trx
          .deleteFrom('inventory_categories')
          .where('id', '=', categoryId)
          .execute();
      } catch (error) {
        if (pg(error).code !== '23503') throw error;
        // A stock count was made for this category.
        throw new ApiException(
          409,
          'CATEGORY_IN_USE',
          'This category was used in a stock count, so it cannot be deleted. Switch it off instead.',
        );
      }
      await this.ledger.audit(trx, actor, 'inventory.category_deleted', {
        categoryId,
        name: category.name,
      });
    });
  }

  private async category(trx: Trx, categoryId: string): Promise<Category> {
    const found = (await this.listCategories(trx)).find(
      (c) => c.id === categoryId,
    );
    if (!found) throw notFound('Category');
    return found;
  }

  /** A category that others can go under: it exists and is itself at the top. */
  private async parent(trx: Trx, parentId: string): Promise<void> {
    const parent = await trx
      .selectFrom('inventory_categories')
      .select(['id', 'parent_id'])
      .where('id', '=', parentId)
      .executeTakeFirst();
    if (!parent) throw fieldError('parentId', 'This category does not exist.');
    if (parent.parent_id) {
      throw fieldError(
        'parentId',
        'Categories can be nested one level deep only.',
      );
    }
  }

  private async uniqueCategory<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (pg(error).constraint === 'inventory_categories_name_key') {
        throw taken(
          'CATEGORY_NAME_TAKEN',
          'name',
          'There is already a category with this name here.',
        );
      }
      throw error;
    }
  }

  // --- Items ----------------------------------------------------------------

  async items(query: ItemsQuery): Promise<Paginated<Item>> {
    return this.tenantDb.run(async (trx) => {
      let base = trx.selectFrom('inventory_items');
      if (query.search) {
        const like = `%${query.search.replace(/[\\%_]/g, '\\$&')}%`;
        base = base.where((eb) =>
          eb.or([eb('name', 'ilike', like), eb('code', 'ilike', like)]),
        );
      }
      if (query.categoryId) {
        const categoryId = query.categoryId;
        base = base.where((eb) =>
          eb.or([
            eb('category_id', '=', categoryId),
            eb(
              'category_id',
              'in',
              eb
                .selectFrom('inventory_categories')
                .select('id')
                .where('parent_id', '=', categoryId),
            ),
          ]),
        );
      }
      if (query.status) base = base.where('status', '=', query.status);
      const total = await base
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .executeTakeFirstOrThrow();
      const column = {
        name: sql`lower(name)`,
        code: sql`lower(code)`,
        createdAt: sql`created_at`,
      }[query.sort.field];
      const { limit, offset } = toLimitOffset(query);
      const rows = await base
        .selectAll()
        .orderBy(column, query.sort.direction)
        .orderBy('id')
        .limit(limit)
        .offset(offset)
        .execute();
      return paginated(await this.present(trx, rows), Number(total.n), query);
    });
  }

  item(itemId: string): Promise<Item> {
    return this.tenantDb.run((trx) => this.one(trx, itemId));
  }

  async createItem(actor: AuthContext, input: CreateItemInput): Promise<Item> {
    return this.tenantDb.run(async (trx) => {
      await this.assertCategory(trx, input.categoryId);
      const names = input.packUnits.map((p) => p.name.toLowerCase());
      if (new Set(names).size !== names.length) {
        throw fieldError('packUnits', 'Two packs have the same name.');
      }
      const code = input.code ?? (await this.nextCode(trx));
      const standard = input.purchaseUnit
        ? standardUnit(input.purchaseUnit)
        : undefined;
      if (standard && standard.base !== input.baseUnit) {
        throw fieldError(
          'purchaseUnit',
          `An item kept in ${input.baseUnit} cannot be bought in ${standard.code}.`,
        );
      }
      const row = await this.uniqueItem(() =>
        trx
          .insertInto('inventory_items')
          .values({
            tenant_id: actor.tenantId,
            name: input.name,
            code,
            category_id: input.categoryId,
            item_type: input.itemType,
            base_unit: input.baseUnit,
            purchase_unit: standard?.code ?? null,
            track_batches: input.trackBatches || input.trackExpiry,
            track_expiry: input.trackExpiry,
          })
          .returningAll()
          .executeTakeFirstOrThrow(),
      );
      for (const pack of input.packUnits) {
        await this.addPack(trx, row, pack);
      }
      if (input.purchaseUnit && !standard) {
        const wanted = input.purchaseUnit.toLowerCase();
        const pack = await trx
          .selectFrom('inventory_pack_units')
          .select('id')
          .where('item_id', '=', row.id)
          .where(sql`lower(name)`, '=', wanted)
          .executeTakeFirst();
        if (!pack) {
          throw fieldError(
            'purchaseUnit',
            'Choose a standard unit or one of the packs.',
          );
        }
        await trx
          .updateTable('inventory_items')
          .set({ purchase_pack_id: pack.id })
          .where('id', '=', row.id)
          .execute();
      }
      await this.ledger.audit(trx, actor, 'inventory.item_created', {
        itemId: row.id,
        name: row.name,
        code: row.code,
      });
      return this.one(trx, row.id);
    });
  }

  async updateItem(
    actor: AuthContext,
    itemId: string,
    input: UpdateItemInput,
  ): Promise<Item> {
    return this.tenantDb.run(async (trx) => {
      const row = await trx
        .selectFrom('inventory_items')
        .selectAll()
        .where('id', '=', itemId)
        .forUpdate()
        .executeTakeFirst();
      if (!row) throw notFound('Item');
      const before = await this.one(trx, itemId);
      if (input.categoryId) await this.assertCategory(trx, input.categoryId);
      const baseUnit = input.baseUnit ?? row.base_unit;
      if (baseUnit !== row.base_unit) {
        if (before.hasMovements) {
          throw new ApiException(
            409,
            'ITEM_HAS_MOVEMENTS',
            'This item already has stock movements, so how it is measured cannot change.',
            [
              {
                field: 'baseUnit',
                message:
                  'This cannot change once the item has stock movements.',
              },
            ],
          );
        }
        if (before.packUnits.length > 0) {
          throw fieldError(
            'baseUnit',
            'Remove the packs of this item first: they are measured in the old unit.',
          );
        }
      }
      const trackExpiry = input.trackExpiry ?? row.track_expiry;
      const trackBatches =
        (input.trackBatches ?? row.track_batches) || trackExpiry;
      if (
        before.hasMovements &&
        (trackBatches !== row.track_batches || trackExpiry !== row.track_expiry)
      ) {
        const stock = await trx
          .selectFrom('stock_balances')
          .select('item_id')
          .where('item_id', '=', itemId)
          .where('quantity', '<>', '0')
          .limit(1)
          .executeTakeFirst();
        if (stock) {
          throw new ApiException(
            409,
            'ITEM_HAS_STOCK',
            'Batch and expiry tracking can change only while no outlet holds stock of this item.',
            [
              {
                field: 'trackBatches',
                message: 'This can change only while no outlet holds stock.',
              },
            ],
          );
        }
      }
      const leaving =
        (input.status === 'inactive' && row.status === 'active') ||
        baseUnit !== row.base_unit;
      if (leaving && !input.confirmRecipes) {
        const recipes = await trx
          .selectFrom('recipe_lines as l')
          .innerJoin('recipes as r', 'r.id', 'l.recipe_id')
          .select('r.name')
          .where('l.item_id', '=', itemId)
          .where('r.status', '=', 'active')
          .orderBy('r.name')
          .execute();
        if (recipes.length > 0 && baseUnit !== row.base_unit) {
          throw new ApiException(
            409,
            'ITEM_IN_RECIPES',
            `The unit cannot change while recipes use ${row.name}: ${recipes.map((r) => r.name).join(', ')}.`,
            [
              {
                field: 'baseUnit',
                message: 'Recipes use this item in its present unit.',
              },
            ],
          );
        }
        if (recipes.length > 0) {
          throw new ApiException(
            409,
            'ITEM_IN_RECIPES',
            `${row.name} is used in these recipes: ${recipes.map((r) => r.name).join(', ')}. Their stock deduction and cost will be wrong until the recipes are changed.`,
            recipes.map((r) => ({ field: 'status', message: r.name })),
          );
        }
      }
      let purchase: { unit: string | null; pack: string | null } | undefined;
      if (input.purchaseUnit !== undefined || baseUnit !== row.base_unit) {
        const wanted =
          input.purchaseUnit !== undefined
            ? input.purchaseUnit
            : (row.purchase_unit ?? row.purchase_pack_id);
        if (wanted === null) purchase = { unit: null, pack: null };
        else {
          const unit = await this.ledger.unit(
            trx,
            { ...row, base_unit: baseUnit },
            wanted,
            'purchaseUnit',
          );
          purchase = unit.packUnitId
            ? { unit: null, pack: unit.packUnitId }
            : { unit: standardUnit(wanted)?.code ?? null, pack: null };
        }
      }
      await this.uniqueItem(() =>
        trx
          .updateTable('inventory_items')
          .set({
            name: input.name,
            code: input.code,
            category_id: input.categoryId,
            item_type: input.itemType,
            base_unit: baseUnit,
            track_batches: trackBatches,
            track_expiry: trackExpiry,
            status: input.status,
            ...(purchase
              ? {
                  purchase_unit: purchase.unit,
                  purchase_pack_id: purchase.pack,
                }
              : {}),
          })
          .where('id', '=', itemId)
          .execute(),
      );
      const after = await this.one(trx, itemId);
      const action =
        before.status === after.status
          ? 'inventory.item_updated'
          : after.status === 'inactive'
            ? 'inventory.item_deactivated'
            : 'inventory.item_activated';
      await this.ledger.audit(trx, actor, action, {
        itemId,
        name: after.name,
        code: after.code,
        changed: Object.keys(input),
      });
      return after;
    });
  }

  async deleteItem(actor: AuthContext, itemId: string): Promise<void> {
    await this.tenantDb.run(async (trx) => {
      const item = await this.one(trx, itemId);
      const inUse = new ApiException(
        409,
        'ITEM_HAS_MOVEMENTS',
        'This item has stock movements, so it cannot be deleted. Switch it off instead.',
      );
      if (item.hasMovements) throw inUse;
      try {
        await trx
          .deleteFrom('stock_balances')
          .where('item_id', '=', itemId)
          .execute();
        await trx
          .deleteFrom('inventory_items')
          .where('id', '=', itemId)
          .execute();
      } catch (error) {
        // Still on a draft transfer or a stock count.
        if (pg(error).code === '23503') throw inUse;
        throw error;
      }
      await this.ledger.audit(trx, actor, 'inventory.item_deleted', {
        itemId,
        name: item.name,
        code: item.code,
      });
    });
  }

  // --- Packs ----------------------------------------------------------------

  async createPack(
    actor: AuthContext,
    itemId: string,
    input: PackUnitInput,
  ): Promise<Item> {
    return this.tenantDb.run(async (trx) => {
      const item = await this.row(trx, itemId);
      await this.addPack(trx, item, input);
      await this.ledger.audit(trx, actor, 'inventory.pack_created', {
        itemId,
        name: item.name,
        pack: input.name,
      });
      return this.one(trx, itemId);
    });
  }

  async updatePack(
    actor: AuthContext,
    packId: string,
    input: UpdatePackUnitInput,
  ): Promise<Item> {
    return this.tenantDb.run(async (trx) => {
      const pack = await trx
        .selectFrom('inventory_pack_units')
        .selectAll()
        .where('id', '=', packId)
        .forUpdate()
        .executeTakeFirst();
      if (!pack) throw notFound('Pack');
      const item = await this.row(trx, pack.item_id);
      let factor: string | undefined;
      if (input.factor !== undefined) {
        factor = await this.packFactor(trx, item, input.factor, input.unit);
        if (Number(factor) !== Number(pack.factor)) {
          if (await this.packUsed(trx, packId)) {
            throw new ApiException(
              409,
              'PACK_IN_USE',
              'This pack was already used to record stock, so what it holds cannot change. Switch it off and add a new pack.',
              [
                {
                  field: 'factor',
                  message:
                    'Already used to record stock. Switch it off and add a new pack.',
                },
              ],
            );
          }
        } else factor = undefined;
      }
      if (input.status === 'inactive' && item.purchase_pack_id === packId) {
        await trx
          .updateTable('inventory_items')
          .set({ purchase_pack_id: null })
          .where('id', '=', item.id)
          .execute();
      }
      await this.uniquePack(() =>
        trx
          .updateTable('inventory_pack_units')
          .set({ name: input.name, factor, status: input.status })
          .where('id', '=', packId)
          .execute(),
      );
      await this.ledger.audit(trx, actor, 'inventory.pack_updated', {
        itemId: item.id,
        name: item.name,
        pack: input.name ?? pack.name,
        changed: Object.keys(input),
      });
      return this.one(trx, item.id);
    });
  }

  private async addPack(trx: Trx, item: ItemRow, input: PackUnitInput) {
    const factor = await this.packFactor(trx, item, input.factor, input.unit);
    if (standardUnit(input.name.toLowerCase())) {
      throw fieldError(
        'name',
        `"${input.name}" is a standard unit. Give the pack another name.`,
      );
    }
    await this.uniquePack(() =>
      trx
        .insertInto('inventory_pack_units')
        .values({
          tenant_id: item.tenant_id,
          item_id: item.id,
          name: input.name,
          factor,
        })
        .execute(),
    );
  }

  /** What a pack holds, in the item's base unit. */
  private async packFactor(
    trx: Trx,
    item: ItemRow,
    amount: number,
    unit: string | undefined,
  ): Promise<string> {
    const standard = standardUnit(unit ?? item.base_unit);
    if (!standard || standard.base !== item.base_unit) {
      throw fieldError(
        'unit',
        `A pack of ${item.name} is measured in ${unitsOf(item.base_unit)
          .map((u) => u.code)
          .join(' or ')}.`,
      );
    }
    const factor = toBase(amount, standard.factor);
    if (Number(factor) <= 0) {
      throw fieldError('factor', 'Enter a number above 0.');
    }
    return factor;
  }

  private async packUsed(trx: Trx, packId: string): Promise<boolean> {
    const used = await trx
      .selectFrom('stock_movements')
      .select('id')
      .where('pack_unit_id', '=', packId)
      .limit(1)
      .executeTakeFirst();
    return Boolean(used);
  }

  private async uniquePack<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (pg(error).constraint === 'inventory_pack_units_name_key') {
        throw taken(
          'PACK_NAME_TAKEN',
          'name',
          'This item already has a pack with this name.',
        );
      }
      throw error;
    }
  }

  // --- Wastage reasons ------------------------------------------------------

  async reasons(actor: AuthContext): Promise<WastageReason[]> {
    return this.tenantDb.run((trx) => this.listReasons(trx, actor.tenantId));
  }

  async listReasons(trx: Trx, tenantId: string): Promise<WastageReason[]> {
    let rows = await this.reasonRows(trx);
    if (rows.length === 0) {
      await trx
        .insertInto('wastage_reasons')
        .values(
          DEFAULT_REASONS.map((reason) => ({
            tenant_id: tenantId,
            name: reason.name,
            system_key: reason.key,
          })),
        )
        .onConflict((oc) => oc.doNothing())
        .execute();
      rows = await this.reasonRows(trx);
    }
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      status: row.status,
      builtIn: row.system_key !== null,
    }));
  }

  private reasonRows(trx: Trx) {
    return trx
      .selectFrom('wastage_reasons')
      .selectAll()
      .orderBy('created_at')
      .orderBy('name')
      .execute();
  }

  /** The reason the software uses for its own entries, by key. */
  async systemReason(trx: Trx, tenantId: string, key: string) {
    await this.listReasons(trx, tenantId);
    return trx
      .selectFrom('wastage_reasons')
      .select(['id', 'name'])
      .where('system_key', '=', key)
      .executeTakeFirstOrThrow();
  }

  async createReason(
    actor: AuthContext,
    input: CreateReasonInput,
  ): Promise<WastageReason[]> {
    return this.tenantDb.run(async (trx) => {
      await this.listReasons(trx, actor.tenantId);
      await this.uniqueReason(() =>
        trx
          .insertInto('wastage_reasons')
          .values({ tenant_id: actor.tenantId, name: input.name })
          .execute(),
      );
      await this.ledger.audit(trx, actor, 'inventory.reason_created', {
        name: input.name,
      });
      return this.listReasons(trx, actor.tenantId);
    });
  }

  async updateReason(
    actor: AuthContext,
    reasonId: string,
    input: UpdateReasonInput,
  ): Promise<WastageReason[]> {
    return this.tenantDb.run(async (trx) => {
      const reason = await trx
        .selectFrom('wastage_reasons')
        .selectAll()
        .where('id', '=', reasonId)
        .executeTakeFirst();
      if (!reason) throw notFound('Reason');
      if (reason.system_key) {
        throw new ApiException(
          409,
          'REASON_BUILT_IN',
          'The software uses this reason itself, so it cannot be changed.',
        );
      }
      await this.uniqueReason(() =>
        trx
          .updateTable('wastage_reasons')
          .set({ name: input.name, status: input.status })
          .where('id', '=', reasonId)
          .execute(),
      );
      await this.ledger.audit(trx, actor, 'inventory.reason_updated', {
        name: input.name ?? reason.name,
        changed: Object.keys(input),
      });
      return this.listReasons(trx, actor.tenantId);
    });
  }

  private async uniqueReason<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (pg(error).constraint === 'wastage_reasons_name_key') {
        throw taken(
          'REASON_NAME_TAKEN',
          'name',
          'There is already a reason with this name.',
        );
      }
      throw error;
    }
  }

  // --- Shared ---------------------------------------------------------------

  private async row(trx: Trx, itemId: string): Promise<ItemRow> {
    const row = await trx
      .selectFrom('inventory_items')
      .selectAll()
      .where('id', '=', itemId)
      .executeTakeFirst();
    if (!row) throw notFound('Item');
    return row;
  }

  async one(trx: Trx, itemId: string): Promise<Item> {
    const [item] = await this.present(trx, [await this.row(trx, itemId)]);
    return item;
  }

  /** Items as the API returns them, with their packs and units. */
  async present(trx: Trx, rows: ItemRow[]): Promise<Item[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const [categories, packs, moved, usedPacks] = await Promise.all([
      trx.selectFrom('inventory_categories').select(['id', 'name']).execute(),
      trx
        .selectFrom('inventory_pack_units')
        .selectAll()
        .where('item_id', 'in', ids)
        .orderBy('created_at')
        .orderBy('name')
        .execute(),
      trx
        .selectFrom('stock_movements')
        .select('item_id')
        .distinct()
        .where('item_id', 'in', ids)
        .execute(),
      trx
        .selectFrom('stock_movements')
        .select('pack_unit_id')
        .distinct()
        .where('item_id', 'in', ids)
        .where('pack_unit_id', 'is not', null)
        .execute(),
    ]);
    const categoryName = new Map(categories.map((c) => [c.id, c.name]));
    const hasMovements = new Set(moved.map((m) => m.item_id));
    const used = new Set(usedPacks.map((p) => p.pack_unit_id));
    return rows.map((row) => {
      const packUnits: PackUnit[] = packs
        .filter((pack) => pack.item_id === row.id)
        .map((pack) => ({
          id: pack.id,
          name: pack.name,
          factor: qty(pack.factor),
          status: pack.status,
          used: used.has(pack.id),
        }));
      const units: UnitOption[] = [
        ...unitsOf(row.base_unit).map((unit) => ({
          value: unit.code,
          label: unit.label,
          factor: unit.factor,
        })),
        ...packUnits
          .filter((pack) => pack.status === 'active')
          .map((pack) => ({
            value: pack.id,
            label: pack.name,
            factor: pack.factor,
          })),
      ];
      const purchaseUnit =
        units.find(
          (unit) => unit.value === (row.purchase_pack_id ?? row.purchase_unit),
        ) ?? null;
      return {
        id: row.id,
        name: row.name,
        code: row.code,
        categoryId: row.category_id,
        categoryName: categoryName.get(row.category_id) ?? '',
        itemType: row.item_type,
        baseUnit: row.base_unit,
        purchaseUnit,
        trackBatches: row.track_batches,
        trackExpiry: row.track_expiry,
        status: row.status,
        packUnits,
        units,
        hasMovements: hasMovements.has(row.id),
      };
    });
  }

  private async assertCategory(trx: Trx, categoryId: string): Promise<void> {
    const category = await trx
      .selectFrom('inventory_categories')
      .select(['id', 'status'])
      .where('id', '=', categoryId)
      .executeTakeFirst();
    if (!category) {
      throw fieldError('categoryId', 'This category does not exist.');
    }
    if (category.status !== 'active') {
      throw fieldError('categoryId', 'This category is switched off.');
    }
  }

  /** The next free code: I0001, I0002, … */
  private async nextCode(trx: Trx): Promise<string> {
    const rows = await trx
      .selectFrom('inventory_items')
      .select('code')
      .where('code', '~', '^I[0-9]{4,}$')
      .execute();
    const highest = rows.reduce(
      (max, row) => Math.max(max, Number(row.code.slice(1))),
      0,
    );
    return `I${String(highest + 1).padStart(4, '0')}`;
  }

  private async uniqueItem<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      const constraint = pg(error).constraint;
      if (constraint === 'inventory_items_code_key') {
        throw taken(
          'ITEM_CODE_TAKEN',
          'code',
          'Another item already has this code.',
        );
      }
      if (constraint === 'inventory_items_name_key') {
        throw taken(
          'ITEM_NAME_TAKEN',
          'name',
          'Another item already has this name.',
        );
      }
      throw error;
    }
  }
}

const unitsOf = (base: BaseUnit) =>
  STANDARD_UNITS.filter((unit) => unit.base === base).sort(
    (a, b) => b.factor - a.factor,
  );
