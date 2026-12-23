import { Injectable, Optional } from '@nestjs/common';
import { type Selectable, sql, type Transaction } from 'kysely';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException } from '../common/api-error.js';
import { diff } from '../common/changes.js';
import {
  type Paginated,
  paginated,
  toLimitOffset,
} from '../common/pagination.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import { EntitlementsService } from '../subscriptions/entitlements.service.js';
import type {
  Database,
  MenuCategoriesTable,
  MenuItemsTable,
  TaxRatesTable,
} from '../database/types.js';
import { RequestContext } from '../logging/request-context.js';
import { FilesService } from '../storage/files.service.js';
import { imageFileKeys, newImageKey, prepareItemImage } from './item-image.js';
import type {
  AppliedTax,
  Category,
  CreateCategoryInput,
  CreateItemInput,
  CreateTaxRateInput,
  Item,
  ListItemsQuery,
  TaxRate,
  UpdateCategoryInput,
  UpdateItemInput,
  UpdateTaxRateInput,
} from './menu.schemas.js';

type Trx = Transaction<Database>;
type TaxRow = Selectable<TaxRatesTable>;
type CategoryRow = Selectable<MenuCategoriesTable>;
type ItemRow = Selectable<MenuItemsTable>;

const notFound = (what: string) =>
  new ApiException(404, 'NOT_FOUND', `${what} not found.`);
const fieldError = (field: string, message: string) =>
  new ApiException(400, 'VALIDATION_FAILED', 'Request validation failed', [
    { field, message },
  ]);
const taken = (code: string, field: string, message: string) =>
  new ApiException(409, code, message, [{ field, message }]);

/** Serving hours are both set or both empty, and not the same time. */
function assertServedHours(from: string | null, to: string | null): void {
  if (from === null && to === null) return;
  if (from === null || to === null) {
    throw fieldError(
      from === null ? 'availableFrom' : 'availableTo',
      'Enter both times, or leave both empty for all day.',
    );
  }
  if (from === to) {
    throw fieldError('availableTo', 'The two times cannot be the same.');
  }
}

const uniqueViolation = (error: unknown): string | undefined => {
  const e = error as { code?: string; constraint?: string };
  return e.code === '23505' ? e.constraint : undefined;
};

/**
 * True when the person may change the menu that every outlet shares: an
 * owner, or a manager who works at every active outlet. A manager of one
 * branch must not change what the other branches sell.
 */
export async function maySharedMenu(
  trx: Trx,
  actor: Pick<AuthContext, 'userId' | 'role'>,
): Promise<boolean> {
  if (actor.role === 'owner') return true;
  if (actor.role !== 'manager') return false;
  const missing = await trx
    .selectFrom('outlets')
    .select('id')
    .where('status', '=', 'active')
    .where('id', 'not in', (eb) =>
      eb
        .selectFrom('user_outlets')
        .select('outlet_id')
        .where('user_id', '=', actor.userId),
    )
    .limit(1)
    .executeTakeFirst();
  return !missing;
}

/**
 * The menu shared by all outlets of one restaurant: GST rates, categories
 * and items. What each outlet sells and charges is layered on top of this.
 */
@Injectable()
export class MenuService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly files: FilesService,
    // Absent in tests that put the app together without subscriptions.
    @Optional() private readonly entitlements?: EntitlementsService,
  ) {}

  // --- GST rates -------------------------------------------------------------

  async listTaxRates(): Promise<TaxRate[]> {
    return this.tenantDb.run(async (trx) => {
      const rows = await trx
        .selectFrom('tax_rates')
        .selectAll()
        .orderBy('rate_bps')
        .orderBy('name')
        .execute();
      const used = await this.taxUsage(trx);
      return rows.map((row) => this.toTaxRate(row, used.get(row.id) ?? 0));
    });
  }

  async createTaxRate(
    actor: AuthContext,
    input: CreateTaxRateInput,
  ): Promise<TaxRate> {
    try {
      return await this.tenantDb.run(async (trx) => {
        if (input.isDefault) await this.clearDefault(trx);
        const row = await trx
          .insertInto('tax_rates')
          .values({
            tenant_id: actor.tenantId,
            name: input.name,
            rate_bps: input.rateBps,
            is_default: input.isDefault ?? false,
          })
          .returningAll()
          .executeTakeFirstOrThrow();
        await this.audit(trx, actor, 'menu.tax_rate_created', {
          taxRateId: row.id,
          name: row.name,
          rateBps: row.rate_bps,
        });
        return this.toTaxRate(row, 0);
      });
    } catch (error) {
      this.rethrowTax(error);
    }
  }

  /**
   * Changes a rate. Bills already issued keep the tax they were made with:
   * a bill stores its own rate, it does not look this one up again.
   */
  async updateTaxRate(
    actor: AuthContext,
    id: string,
    input: UpdateTaxRateInput,
  ): Promise<TaxRate> {
    try {
      return await this.tenantDb.run(async (trx) => {
        const before = await trx
          .selectFrom('tax_rates')
          .selectAll()
          .where('id', '=', id)
          .forUpdate()
          .executeTakeFirst();
        if (!before) throw notFound('GST rate');

        const changes = diff(
          {
            name: before.name,
            rateBps: before.rate_bps,
            isDefault: before.is_default,
            status: before.status,
          },
          input,
        );
        const usedBy = (await this.taxUsage(trx)).get(id) ?? 0;
        if (Object.keys(changes).length === 0) {
          return this.toTaxRate(before, usedBy);
        }
        if (input.status === 'inactive' && before.is_default) {
          throw new ApiException(
            409,
            'DEFAULT_TAX_RATE',
            'Choose another default GST rate before switching this one off.',
          );
        }
        if (input.isDefault) {
          if ((input.status ?? before.status) === 'inactive') {
            throw fieldError(
              'isDefault',
              'An inactive rate cannot be the default.',
            );
          }
          await this.clearDefault(trx);
        }
        const after = await trx
          .updateTable('tax_rates')
          .set({
            name: input.name,
            rate_bps: input.rateBps,
            is_default: input.isDefault,
            status: input.status,
          })
          .where('id', '=', id)
          .returningAll()
          .executeTakeFirstOrThrow();
        await this.audit(trx, actor, 'menu.tax_rate_updated', {
          taxRateId: id,
          name: after.name,
          changes,
        });
        return this.toTaxRate(after, usedBy);
      });
    } catch (error) {
      this.rethrowTax(error);
    }
  }

  // --- Categories ------------------------------------------------------------

  async listCategories(archived: boolean): Promise<Category[]> {
    return this.tenantDb.run(async (trx) => {
      const rows = await trx
        .selectFrom('menu_categories')
        .selectAll()
        .where('archived_at', archived ? 'is not' : 'is', null)
        .orderBy('position')
        .orderBy('name')
        .execute();
      const counts = await this.itemCounts(trx);
      return rows.map((row) => this.toCategory(row, counts.get(row.id) ?? 0));
    });
  }

  async createCategory(
    actor: AuthContext,
    input: CreateCategoryInput,
  ): Promise<Category> {
    try {
      return await this.tenantDb.run(async (trx) => {
        await this.assertSharedMenu(trx, actor);
        if (input.taxRateId) await this.assertTaxRate(trx, input.taxRateId);
        // A new category goes to the end of the menu.
        const last = await trx
          .selectFrom('menu_categories')
          .select((eb) => eb.fn.max('position').as('max'))
          .executeTakeFirst();
        const row = await trx
          .insertInto('menu_categories')
          .values({
            tenant_id: actor.tenantId,
            name: input.name,
            description: input.description ?? null,
            tax_rate_id: input.taxRateId ?? null,
            position: (last?.max ?? 0) + 1,
          })
          .returningAll()
          .executeTakeFirstOrThrow();
        await this.audit(trx, actor, 'menu.category_created', {
          categoryId: row.id,
          name: row.name,
        });
        return this.toCategory(row, 0);
      });
    } catch (error) {
      this.rethrowCategory(error);
    }
  }

  async updateCategory(
    actor: AuthContext,
    id: string,
    input: UpdateCategoryInput,
  ): Promise<Category> {
    try {
      return await this.tenantDb.run(async (trx) => {
        await this.assertSharedMenu(trx, actor);
        const before = await this.category(trx, id, true);
        if (input.taxRateId) await this.assertTaxRate(trx, input.taxRateId);
        const changes = diff(
          {
            name: before.name,
            description: before.description,
            taxRateId: before.tax_rate_id,
            status: before.status,
          },
          input,
        );
        const count = (await this.itemCounts(trx)).get(id) ?? 0;
        if (Object.keys(changes).length === 0) {
          return this.toCategory(before, count);
        }
        const after = await trx
          .updateTable('menu_categories')
          .set({
            name: input.name,
            description: input.description,
            tax_rate_id: input.taxRateId,
            status: input.status,
          })
          .where('id', '=', id)
          .returningAll()
          .executeTakeFirstOrThrow();
        await this.audit(trx, actor, 'menu.category_updated', {
          categoryId: id,
          name: after.name,
          changes,
        });
        return this.toCategory(after, count);
      });
    } catch (error) {
      this.rethrowCategory(error);
    }
  }

  /** Saves a new order. The list must name every current category once. */
  async reorderCategories(
    actor: AuthContext,
    ids: string[],
  ): Promise<Category[]> {
    await this.tenantDb.run(async (trx) => {
      await this.assertSharedMenu(trx, actor);
      const current = await trx
        .selectFrom('menu_categories')
        .select(['id', 'position'])
        .where('archived_at', 'is', null)
        .orderBy('position')
        .orderBy('name')
        .forUpdate()
        .execute();
      const known = new Set(current.map((c) => c.id));
      if (ids.length !== known.size || ids.some((i) => !known.has(i))) {
        throw fieldError(
          'ids',
          'The menu changed while you were sorting. Reload and try again.',
        );
      }
      if (current.every((c, index) => c.id === ids[index])) return;
      for (const [index, categoryId] of ids.entries()) {
        await trx
          .updateTable('menu_categories')
          .set({ position: index + 1 })
          .where('id', '=', categoryId)
          .execute();
      }
      await this.audit(trx, actor, 'menu.categories_reordered', {
        count: ids.length,
      });
    });
    return this.listCategories(false);
  }

  /** Hides a category and everything in it. Nothing is deleted. */
  async archiveCategory(actor: AuthContext, id: string): Promise<Category> {
    return this.tenantDb.run(async (trx) => {
      await this.assertSharedMenu(trx, actor);
      const before = await this.category(trx, id, true);
      const count = (await this.itemCounts(trx)).get(id) ?? 0;
      if (before.archived_at) return this.toCategory(before, count);
      const after = await trx
        .updateTable('menu_categories')
        .set({ archived_at: new Date() })
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.audit(trx, actor, 'menu.category_archived', {
        categoryId: id,
        name: after.name,
        items: count,
      });
      return this.toCategory(after, count);
    });
  }

  async restoreCategory(actor: AuthContext, id: string): Promise<Category> {
    return this.tenantDb.run(async (trx) => {
      await this.assertSharedMenu(trx, actor);
      const before = await this.category(trx, id, true);
      const count = (await this.itemCounts(trx)).get(id) ?? 0;
      if (!before.archived_at) return this.toCategory(before, count);
      const last = await trx
        .selectFrom('menu_categories')
        .select((eb) => eb.fn.max('position').as('max'))
        .where('archived_at', 'is', null)
        .executeTakeFirst();
      const after = await trx
        .updateTable('menu_categories')
        .set({ archived_at: null, position: (last?.max ?? 0) + 1 })
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.audit(trx, actor, 'menu.category_restored', {
        categoryId: id,
        name: after.name,
      });
      return this.toCategory(after, count);
    });
  }

  /** Removes a category for good. Only one that never held an item. */
  async deleteCategory(actor: AuthContext, id: string): Promise<void> {
    await this.tenantDb.run(async (trx) => {
      await this.assertSharedMenu(trx, actor);
      const row = await this.category(trx, id, true);
      const item = await trx
        .selectFrom('menu_items')
        .select('id')
        .where('category_id', '=', id)
        .limit(1)
        .executeTakeFirst();
      if (item) {
        throw new ApiException(
          409,
          'CATEGORY_HAS_ITEMS',
          'This category has items, so it cannot be deleted. Archive it instead.',
        );
      }
      await trx.deleteFrom('menu_categories').where('id', '=', id).execute();
      await this.audit(trx, actor, 'menu.category_deleted', {
        categoryId: id,
        name: row.name,
      });
    });
  }

  // --- Items -----------------------------------------------------------------

  async listItems(query: ListItemsQuery): Promise<Paginated<Item>> {
    const column = {
      position: 'menu_items.position',
      name: 'menu_items.name',
      price: 'menu_items.price_paise',
      createdAt: 'menu_items.created_at',
    }[query.sort.field] as 'menu_items.position';
    const { limit, offset } = toLimitOffset(query);
    const like = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

    return this.tenantDb.run(async (trx) => {
      let base = trx
        .selectFrom('menu_items')
        .innerJoin(
          'menu_categories',
          'menu_categories.id',
          'menu_items.category_id',
        )
        .where(
          'menu_items.archived_at',
          query.archived ? 'is not' : 'is',
          null,
        );
      // Items of an archived category are hidden with it; restoring the
      // category brings them back.
      if (!query.archived) {
        base = base.where('menu_categories.archived_at', 'is', null);
      }
      if (query.categoryId) {
        base = base.where('menu_items.category_id', '=', query.categoryId);
      }
      if (query.foodType) {
        base = base.where('menu_items.food_type', '=', query.foodType);
      }
      if (query.status) {
        base = base.where('menu_items.status', '=', query.status);
      }
      if (query.q) {
        const text = like(query.q);
        base = base.where((eb) =>
          eb.or([
            eb('menu_items.name', 'ilike', text),
            eb('menu_items.code', 'ilike', text),
          ]),
        );
      }
      const [{ total }, rows] = await Promise.all([
        base
          .select((eb) => eb.fn.countAll<string>().as('total'))
          .executeTakeFirstOrThrow(),
        base
          .selectAll('menu_items')
          .orderBy(column, query.sort.direction)
          .orderBy('menu_items.name')
          .orderBy('menu_items.id')
          .limit(limit)
          .offset(offset)
          .execute(),
      ]);
      return paginated(await this.toItems(trx, rows), Number(total), query);
    });
  }

  async getItem(id: string): Promise<Item> {
    return this.tenantDb.run(async (trx) => {
      const [item] = await this.toItems(trx, [await this.item(trx, id)]);
      return item;
    });
  }

  async createItem(actor: AuthContext, input: CreateItemInput): Promise<Item> {
    try {
      return await this.tenantDb.run(async (trx) => {
        await this.assertSharedMenu(trx, actor);
        await this.assertCategory(trx, input.categoryId);
        // The plan says how many the restaurant may have.
        await this.entitlements?.assertRoomFor(
          trx,
          actor.tenantId,
          'menu_items',
        );
        if (input.taxRateId) await this.assertTaxRate(trx, input.taxRateId);
        assertServedHours(
          input.availableFrom ?? null,
          input.availableTo ?? null,
        );
        const last = await trx
          .selectFrom('menu_items')
          .select((eb) => eb.fn.max('position').as('max'))
          .where('category_id', '=', input.categoryId)
          .executeTakeFirst();
        const row = await trx
          .insertInto('menu_items')
          .values({
            tenant_id: actor.tenantId,
            category_id: input.categoryId,
            name: input.name,
            code: input.code ?? null,
            description: input.description ?? null,
            food_type: input.foodType,
            price_paise: input.pricePaise,
            tax_rate_id: input.taxRateId ?? null,
            hsn_code: input.hsnCode ?? null,
            available_from: input.availableFrom ?? null,
            available_to: input.availableTo ?? null,
            position: (last?.max ?? 0) + 1,
          })
          .returningAll()
          .executeTakeFirstOrThrow();
        if (input.outletIds) {
          await this.sellOnlyAt(trx, actor, row.id, input.outletIds);
        }
        await this.audit(trx, actor, 'menu.item_created', {
          itemId: row.id,
          name: row.name,
          pricePaise: row.price_paise,
        });
        const [item] = await this.toItems(trx, [row]);
        return item;
      });
    } catch (error) {
      this.rethrowItem(error);
    }
  }

  /**
   * Changes an item. Orders and bills keep the name and price they were made
   * with: they store their own copy and never read the menu again.
   */
  async updateItem(
    actor: AuthContext,
    id: string,
    input: UpdateItemInput,
  ): Promise<Item> {
    try {
      return await this.tenantDb.run(async (trx) => {
        await this.assertSharedMenu(trx, actor);
        const before = await this.item(trx, id, true);
        if (input.categoryId && input.categoryId !== before.category_id) {
          await this.assertCategory(trx, input.categoryId);
        }
        if (input.taxRateId) await this.assertTaxRate(trx, input.taxRateId);
        const changes = diff(
          {
            name: before.name,
            categoryId: before.category_id,
            code: before.code,
            description: before.description,
            foodType: before.food_type,
            pricePaise: before.price_paise,
            taxRateId: before.tax_rate_id,
            hsnCode: before.hsn_code,
            availableFrom: before.available_from,
            availableTo: before.available_to,
            status: before.status,
          },
          input,
        );
        if (Object.keys(changes).length === 0) {
          return (await this.toItems(trx, [before]))[0];
        }
        assertServedHours(
          input.availableFrom === undefined
            ? before.available_from
            : input.availableFrom,
          input.availableTo === undefined
            ? before.available_to
            : input.availableTo,
        );
        let position: number | undefined;
        if (changes.categoryId) {
          // Moved items go to the end of their new category.
          const last = await trx
            .selectFrom('menu_items')
            .select((eb) => eb.fn.max('position').as('max'))
            .where('category_id', '=', input.categoryId!)
            .executeTakeFirst();
          position = (last?.max ?? 0) + 1;
        }
        const after = await trx
          .updateTable('menu_items')
          .set({
            name: input.name,
            category_id: input.categoryId,
            code: input.code,
            description: input.description,
            food_type: input.foodType,
            price_paise: input.pricePaise,
            tax_rate_id: input.taxRateId,
            hsn_code: input.hsnCode,
            available_from: input.availableFrom,
            available_to: input.availableTo,
            status: input.status,
            position,
          })
          .where('id', '=', id)
          .returningAll()
          .executeTakeFirstOrThrow();
        await this.audit(trx, actor, 'menu.item_updated', {
          itemId: id,
          name: after.name,
          changes,
        });
        return (await this.toItems(trx, [after]))[0];
      });
    } catch (error) {
      this.rethrowItem(error);
    }
  }

  /**
   * Sets or replaces an item's photo. The new files are stored first and the
   * old ones removed only after the item points at the new ones, so a failure
   * part-way never leaves the item without its photo.
   */
  async setItemImage(
    actor: AuthContext,
    id: string,
    bytes: Buffer,
  ): Promise<Item> {
    await this.tenantDb.run(async (trx) => {
      await this.assertSharedMenu(trx, actor);
      await this.item(trx, id);
    });
    const { large, small } = await prepareItemImage(bytes);
    const imageKey = newImageKey(actor.tenantId, id);
    const keys = imageFileKeys(imageKey);
    await this.files.put(keys.large, large, 'image/webp');
    await this.files.put(keys.small, small, 'image/webp');

    let previous: string | null = null;
    try {
      const item = await this.tenantDb.run(async (trx) => {
        const before = await this.item(trx, id, true);
        previous = before.image_key;
        const after = await trx
          .updateTable('menu_items')
          .set({ image_key: imageKey })
          .where('id', '=', id)
          .returningAll()
          .executeTakeFirstOrThrow();
        await this.audit(
          trx,
          actor,
          before.image_key
            ? 'menu.item_image_replaced'
            : 'menu.item_image_added',
          { itemId: id, name: after.name },
        );
        return (await this.toItems(trx, [after]))[0];
      });
      await this.removeImageFiles(previous);
      return item;
    } catch (error) {
      // The item was not updated, so the files just stored belong to nothing.
      await this.removeImageFiles(imageKey);
      throw error;
    }
  }

  async removeItemImage(actor: AuthContext, id: string): Promise<Item> {
    let previous: string | null = null;
    const item = await this.tenantDb.run(async (trx) => {
      await this.assertSharedMenu(trx, actor);
      const before = await this.item(trx, id, true);
      previous = before.image_key;
      if (!before.image_key) return (await this.toItems(trx, [before]))[0];
      const after = await trx
        .updateTable('menu_items')
        .set({ image_key: null })
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.audit(trx, actor, 'menu.item_image_removed', {
        itemId: id,
        name: after.name,
      });
      return (await this.toItems(trx, [after]))[0];
    });
    await this.removeImageFiles(previous);
    return item;
  }

  /** Removes a photo's files. Failing to tidy up must not fail the request. */
  private async removeImageFiles(imageKey: string | null): Promise<void> {
    if (!imageKey) return;
    const keys = imageFileKeys(imageKey);
    await this.files.remove([keys.large, keys.small]).catch(() => undefined);
  }

  async archiveItem(actor: AuthContext, id: string): Promise<Item> {
    return this.setItemArchived(actor, id, true);
  }

  async restoreItem(actor: AuthContext, id: string): Promise<Item> {
    return this.setItemArchived(actor, id, false);
  }

  private async setItemArchived(
    actor: AuthContext,
    id: string,
    archived: boolean,
  ): Promise<Item> {
    return this.tenantDb.run(async (trx) => {
      await this.assertSharedMenu(trx, actor);
      const before = await this.item(trx, id, true);
      if (Boolean(before.archived_at) === archived) {
        return (await this.toItems(trx, [before]))[0];
      }
      const after = await trx
        .updateTable('menu_items')
        .set({ archived_at: archived ? new Date() : null })
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.audit(
        trx,
        actor,
        archived ? 'menu.item_archived' : 'menu.item_restored',
        { itemId: id, name: after.name },
      );
      return (await this.toItems(trx, [after]))[0];
    });
  }

  // --- Helpers ---------------------------------------------------------------

  async assertSharedMenu(trx: Trx, actor: AuthContext): Promise<void> {
    if (await maySharedMenu(trx, actor)) return;
    throw new ApiException(
      403,
      'FORBIDDEN',
      'Only an owner, or a manager who works at every outlet, can change the menu shared by all outlets.',
    );
  }

  private async category(
    trx: Trx,
    id: string,
    lock = false,
  ): Promise<CategoryRow> {
    let query = trx
      .selectFrom('menu_categories')
      .selectAll()
      .where('id', '=', id);
    if (lock) query = query.forUpdate();
    const row = await query.executeTakeFirst();
    if (!row) throw notFound('Category');
    return row;
  }

  async item(trx: Trx, id: string, lock = false): Promise<ItemRow> {
    let query = trx.selectFrom('menu_items').selectAll().where('id', '=', id);
    if (lock) query = query.forUpdate();
    const row = await query.executeTakeFirst();
    if (!row) throw notFound('Item');
    return row;
  }

  /** An item can only go into a current category of this restaurant. */
  private async assertCategory(trx: Trx, id: string): Promise<void> {
    const row = await trx
      .selectFrom('menu_categories')
      .select(['id', 'archived_at'])
      .where('id', '=', id)
      .executeTakeFirst();
    if (!row) throw fieldError('categoryId', 'Choose a category.');
    if (row.archived_at) {
      throw fieldError(
        'categoryId',
        'This category is archived. Choose another, or restore it first.',
      );
    }
  }

  /** Switches a new item off at every outlet except the ones named. */
  private async sellOnlyAt(
    trx: Trx,
    actor: AuthContext,
    itemId: string,
    outletIds: string[],
  ): Promise<void> {
    const outlets = await trx.selectFrom('outlets').select('id').execute();
    const known = new Set(outlets.map((o) => o.id));
    if (outletIds.some((o) => !known.has(o))) {
      throw fieldError('outletIds', 'One of these outlets does not exist.');
    }
    const others = outlets.filter((o) => !outletIds.includes(o.id));
    if (others.length === 0) return;
    await trx
      .insertInto('outlet_menu_off')
      .values(
        others.map((o) => ({
          tenant_id: actor.tenantId,
          outlet_id: o.id,
          item_id: itemId,
        })),
      )
      .execute();
  }

  private async assertTaxRate(trx: Trx, id: string): Promise<void> {
    const row = await trx
      .selectFrom('tax_rates')
      .select(['id', 'status'])
      .where('id', '=', id)
      .executeTakeFirst();
    if (!row) throw fieldError('taxRateId', 'Choose a GST rate.');
    if (row.status !== 'active') {
      throw fieldError('taxRateId', 'This GST rate is switched off.');
    }
  }

  private async clearDefault(trx: Trx): Promise<void> {
    await trx
      .updateTable('tax_rates')
      .set({ is_default: false })
      .where('is_default', '=', true)
      .execute();
  }

  /** How many categories and items name each rate. */
  private async taxUsage(trx: Trx): Promise<Map<string, number>> {
    const rows = await sql<{ id: string; n: string }>`
      select tax_rate_id as id, count(*) as n from (
        select tax_rate_id from menu_items where tax_rate_id is not null
        union all
        select tax_rate_id from menu_categories where tax_rate_id is not null
      ) used group by tax_rate_id
    `.execute(trx);
    return new Map(rows.rows.map((r) => [r.id, Number(r.n)]));
  }

  private async itemCounts(trx: Trx): Promise<Map<string, number>> {
    const rows = await trx
      .selectFrom('menu_items')
      .select(['category_id'])
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('archived_at', 'is', null)
      .groupBy('category_id')
      .execute();
    return new Map(rows.map((r) => [r.category_id, Number(r.n)]));
  }

  private toTaxRate(row: TaxRow, usedBy: number): TaxRate {
    return {
      id: row.id,
      name: row.name,
      rateBps: row.rate_bps,
      cgstBps: row.rate_bps / 2,
      sgstBps: row.rate_bps / 2,
      isDefault: row.is_default,
      status: row.status,
      usedBy,
    };
  }

  private toCategory(row: CategoryRow, itemCount: number): Category {
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      position: row.position,
      taxRateId: row.tax_rate_id,
      status: row.status,
      archived: row.archived_at !== null,
      itemCount,
    };
  }

  /** Adds to each item its category and the GST it is billed with. */
  async toItems(trx: Trx, rows: ItemRow[]): Promise<Item[]> {
    if (rows.length === 0) return [];
    const itemIds = rows.map((r) => r.id);
    const [categories, rates, variants, links] = await Promise.all([
      trx
        .selectFrom('menu_categories')
        .selectAll()
        .where('id', 'in', [...new Set(rows.map((r) => r.category_id))])
        .execute(),
      trx.selectFrom('tax_rates').selectAll().execute(),
      trx
        .selectFrom('menu_item_variants')
        .selectAll()
        .where('item_id', 'in', itemIds)
        .orderBy('position')
        .orderBy('name')
        .execute(),
      trx
        .selectFrom('menu_item_modifier_groups')
        .select(['item_id', 'group_id'])
        .where('item_id', 'in', itemIds)
        .orderBy('position')
        .execute(),
    ]);
    const categoryOf = new Map(categories.map((c) => [c.id, c]));
    const rateOf = new Map(rates.map((r) => [r.id, r]));
    const fallback = rates.find((r) => r.is_default);

    return rows.map((row) => {
      const category = categoryOf.get(row.category_id)!;
      const own = row.tax_rate_id ? rateOf.get(row.tax_rate_id) : undefined;
      const fromCategory = category.tax_rate_id
        ? rateOf.get(category.tax_rate_id)
        : undefined;
      const applied = own ?? fromCategory ?? fallback;
      if (!applied) {
        // Every restaurant is created with a default rate, and the last one
        // cannot be switched off.
        throw new Error(`Restaurant ${row.tenant_id} has no default GST rate.`);
      }
      const tax: AppliedTax = {
        id: applied.id,
        name: applied.name,
        rateBps: applied.rate_bps,
        source: own ? 'item' : fromCategory ? 'category' : 'default',
      };
      const archived = row.archived_at !== null;
      return {
        id: row.id,
        name: row.name,
        categoryId: row.category_id,
        categoryName: category.name,
        code: row.code,
        description: row.description,
        foodType: row.food_type,
        pricePaise: row.price_paise,
        taxRateId: row.tax_rate_id,
        tax,
        hsnCode: row.hsn_code,
        availableFrom: row.available_from,
        availableTo: row.available_to,
        image: row.image_key
          ? {
              url: this.files.url(imageFileKeys(row.image_key).large),
              thumbUrl: this.files.url(imageFileKeys(row.image_key).small),
            }
          : null,
        position: row.position,
        status: row.status,
        archived,
        sellable:
          !archived &&
          row.status === 'active' &&
          category.status === 'active' &&
          category.archived_at === null,
        variants: variants
          .filter((v) => v.item_id === row.id)
          .map((v) => ({
            id: v.id,
            name: v.name,
            pricePaise: v.price_paise,
            isDefault: v.is_default,
            status: v.status,
          })),
        modifierGroupIds: links
          .filter((l) => l.item_id === row.id)
          .map((l) => l.group_id),
        createdAt: row.created_at.toISOString(),
      };
    });
  }

  private rethrowTax(error: unknown): never {
    if (uniqueViolation(error) === 'tax_rates_tenant_name_key') {
      throw taken(
        'TAX_RATE_NAME_TAKEN',
        'name',
        'Another GST rate already has this name.',
      );
    }
    throw error;
  }

  private rethrowCategory(error: unknown): never {
    if (uniqueViolation(error) === 'menu_categories_tenant_name_key') {
      throw taken(
        'CATEGORY_NAME_TAKEN',
        'name',
        'Another category already has this name. Archived categories count too.',
      );
    }
    throw error;
  }

  private rethrowItem(error: unknown): never {
    const constraint = uniqueViolation(error);
    if (constraint === 'menu_items_tenant_code_key') {
      throw taken(
        'ITEM_CODE_TAKEN',
        'code',
        'Another item already has this short code.',
      );
    }
    if (constraint === 'menu_items_category_name_key') {
      throw taken(
        'ITEM_NAME_TAKEN',
        'name',
        'This category already has an item with this name.',
      );
    }
    throw error;
  }

  async audit(
    trx: Trx,
    actor: AuthContext,
    action: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    const request = RequestContext.get();
    await trx
      .insertInto('audit_logs')
      .values({
        tenant_id: actor.tenantId,
        user_id: actor.userId,
        action,
        ip: request?.ip ?? null,
        user_agent: request?.userAgent ?? null,
        metadata: JSON.stringify(metadata),
      })
      .execute();
  }
}
