import { Injectable } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException } from '../common/api-error.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import type { Database, OrderChannel } from '../database/types.js';
import { OutletAccessService } from '../outlets/outlet-access.service.js';
import type {
  Item,
  ItemPrices,
  ModifierGroup,
  SaveModifierGroupInput,
  SetOutletPricesInput,
  SetVariantsInput,
} from './menu.schemas.js';
import { MenuService } from './menu.service.js';

type Trx = Transaction<Database>;

const fieldError = (field: string, message: string) =>
  new ApiException(400, 'VALIDATION_FAILED', 'Request validation failed', [
    { field, message },
  ]);
const notFound = (what: string) =>
  new ApiException(404, 'NOT_FOUND', `${what} not found.`);

/**
 * What hangs off a menu item: its sizes (variants), the add-on groups
 * offered with it, and the prices outlets charge for it.
 */
@Injectable()
export class MenuExtrasService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly menu: MenuService,
    private readonly outletAccess: OutletAccessService,
  ) {}

  // --- Variants --------------------------------------------------------------

  /**
   * Replaces an item's variants with the list given, in that order. A variant
   * with an id is changed, one without is added, and one left out is removed.
   */
  async setVariants(
    actor: AuthContext,
    itemId: string,
    input: SetVariantsInput,
  ): Promise<Item> {
    return this.tenantDb.run(async (trx) => {
      await this.menu.assertSharedMenu(trx, actor);
      const item = await this.menu.item(trx, itemId, true);
      const before = await trx
        .selectFrom('menu_item_variants')
        .selectAll()
        .where('item_id', '=', itemId)
        .orderBy('position')
        .execute();
      const known = new Set(before.map((v) => v.id));
      for (const [index, variant] of input.variants.entries()) {
        if (variant.id && !known.has(variant.id)) {
          throw fieldError(
            `variants.${index}.id`,
            'This variant does not belong to the item.',
          );
        }
      }

      const list = input.variants.map((v) => ({
        ...v,
        status: v.status ?? ('active' as const),
      }));
      // One active variant is always the default: the one marked, else the first.
      const active = list.filter((v) => v.status === 'active');
      const chosen = active.find((v) => v.isDefault) ?? active[0];

      const kept = new Set(list.flatMap((v) => (v.id ? [v.id] : [])));
      const removed = before.filter((v) => !kept.has(v.id));
      if (removed.length > 0) {
        await trx
          .deleteFrom('menu_item_variants')
          .where(
            'id',
            'in',
            removed.map((v) => v.id),
          )
          .execute();
      }
      // Clear the default first, so the "one default" rule is never broken mid-way,
      // and park the names so two variants can swap names in one save.
      if (before.length > removed.length) {
        await trx
          .updateTable('menu_item_variants')
          .set(() => ({
            is_default: false,
            name: sql<string>`'~' || id::text`,
          }))
          .where('item_id', '=', itemId)
          .execute();
      }
      for (const [index, variant] of list.entries()) {
        const values = {
          name: variant.name,
          price_paise: variant.pricePaise,
          position: index + 1,
          is_default: variant === chosen,
          status: variant.status,
        };
        if (variant.id) {
          await trx
            .updateTable('menu_item_variants')
            .set(values)
            .where('id', '=', variant.id)
            .execute();
        } else {
          await trx
            .insertInto('menu_item_variants')
            .values({ tenant_id: actor.tenantId, item_id: itemId, ...values })
            .execute();
        }
      }
      // The item's own price follows the default variant, so lists and
      // reports that show one price show a real one.
      if (chosen && chosen.pricePaise !== item.price_paise) {
        await trx
          .updateTable('menu_items')
          .set({ price_paise: chosen.pricePaise })
          .where('id', '=', itemId)
          .execute();
      }

      const summary = (
        rows: {
          name: string;
          price_paise?: number;
          pricePaise?: number;
          status: string;
        }[],
      ) =>
        rows.map((v) => ({
          name: v.name,
          pricePaise: v.price_paise ?? v.pricePaise,
          status: v.status,
        }));
      const from = summary(before);
      const to = summary(list);
      if (JSON.stringify(from) !== JSON.stringify(to)) {
        await this.menu.audit(trx, actor, 'menu.item_variants_changed', {
          itemId,
          name: item.name,
          changes: { variants: { from, to } },
        });
      }
      const fresh = await this.menu.item(trx, itemId);
      return (await this.menu.toItems(trx, [fresh]))[0];
    });
  }

  // --- Add-on groups ---------------------------------------------------------

  async listGroups(): Promise<ModifierGroup[]> {
    return this.tenantDb.run((trx) => this.groups(trx));
  }

  async getGroup(id: string): Promise<ModifierGroup> {
    return this.tenantDb.run(async (trx) => {
      const [group] = await this.groups(trx, id);
      if (!group) throw notFound('Add-on group');
      return group;
    });
  }

  /** Adds a group, or replaces the one with this id, options included. */
  async saveGroup(
    actor: AuthContext,
    id: string | undefined,
    input: SaveModifierGroupInput,
  ): Promise<ModifierGroup> {
    try {
      return await this.tenantDb.run(async (trx) => {
        await this.menu.assertSharedMenu(trx, actor);
        let groupId = id;
        let before: ModifierGroup | undefined;
        if (groupId) {
          [before] = await this.groups(trx, groupId, true);
          if (!before) throw notFound('Add-on group');
          await trx
            .updateTable('modifier_groups')
            .set({
              name: input.name,
              min_select: input.minSelect,
              max_select: input.maxSelect,
              status: input.status,
            })
            .where('id', '=', groupId)
            .execute();
        } else {
          const row = await trx
            .insertInto('modifier_groups')
            .values({
              tenant_id: actor.tenantId,
              name: input.name,
              min_select: input.minSelect,
              max_select: input.maxSelect,
            })
            .returning('id')
            .executeTakeFirstOrThrow();
          groupId = row.id;
        }

        const known = new Set(before?.options.map((o) => o.id) ?? []);
        for (const [index, option] of input.options.entries()) {
          if (option.id && !known.has(option.id)) {
            throw fieldError(
              `options.${index}.id`,
              'This option does not belong to the group.',
            );
          }
        }
        const kept = new Set(
          input.options.flatMap((o) => (o.id ? [o.id] : [])),
        );
        const removed = [...known].filter((optionId) => !kept.has(optionId));
        if (removed.length > 0) {
          await trx
            .deleteFrom('modifier_options')
            .where('id', 'in', removed)
            .execute();
        }
        if (known.size > removed.length) {
          await trx
            .updateTable('modifier_options')
            .set(() => ({ name: sql<string>`'~' || id::text` }))
            .where('group_id', '=', groupId)
            .execute();
        }
        for (const [index, option] of input.options.entries()) {
          const values = {
            name: option.name,
            price_paise: option.pricePaise,
            food_type: option.foodType ?? null,
            position: index + 1,
            status: option.status ?? ('active' as const),
          };
          if (option.id) {
            await trx
              .updateTable('modifier_options')
              .set(values)
              .where('id', '=', option.id)
              .execute();
          } else {
            await trx
              .insertInto('modifier_options')
              .values({
                tenant_id: actor.tenantId,
                group_id: groupId,
                ...values,
              })
              .execute();
          }
        }
        const [after] = await this.groups(trx, groupId);
        const strip = (g: ModifierGroup | undefined) =>
          g && {
            name: g.name,
            minSelect: g.minSelect,
            maxSelect: g.maxSelect,
            status: g.status,
            options: g.options.map(({ id: _id, ...option }) => option),
          };
        if (JSON.stringify(strip(before)) !== JSON.stringify(strip(after))) {
          await this.menu.audit(
            trx,
            actor,
            before ? 'menu.addon_group_updated' : 'menu.addon_group_created',
            before
              ? {
                  groupId,
                  name: after.name,
                  changes: { group: { from: strip(before), to: strip(after) } },
                }
              : { groupId, name: after.name, options: after.options.length },
          );
        }
        return after;
      });
    } catch (error) {
      const e = error as { code?: string; constraint?: string };
      if (
        e.code === '23505' &&
        e.constraint === 'modifier_groups_tenant_name_key'
      ) {
        const message = 'Another add-on group already has this name.';
        throw new ApiException(409, 'ADDON_GROUP_NAME_TAKEN', message, [
          { field: 'name', message },
        ]);
      }
      throw error;
    }
  }

  /** Removes a group that no item uses. One in use is switched off instead. */
  async deleteGroup(actor: AuthContext, id: string): Promise<void> {
    await this.tenantDb.run(async (trx) => {
      await this.menu.assertSharedMenu(trx, actor);
      const [group] = await this.groups(trx, id, true);
      if (!group) throw notFound('Add-on group');
      if (group.usedBy > 0) {
        throw new ApiException(
          409,
          'ADDON_GROUP_IN_USE',
          `This group is offered with ${group.usedBy === 1 ? '1 item' : `${group.usedBy} items`}. Remove it from them first, or switch it off.`,
        );
      }
      await trx.deleteFrom('modifier_groups').where('id', '=', id).execute();
      await this.menu.audit(trx, actor, 'menu.addon_group_deleted', {
        groupId: id,
        name: group.name,
      });
    });
  }

  /** Sets which add-on groups are offered with an item, in order. */
  async setItemGroups(
    actor: AuthContext,
    itemId: string,
    groupIds: string[],
  ): Promise<Item> {
    return this.tenantDb.run(async (trx) => {
      await this.menu.assertSharedMenu(trx, actor);
      const item = await this.menu.item(trx, itemId, true);
      if (groupIds.length > 0) {
        const found = await trx
          .selectFrom('modifier_groups')
          .select('id')
          .where('id', 'in', groupIds)
          .execute();
        if (found.length !== groupIds.length) {
          throw fieldError(
            'groupIds',
            'One of these add-on groups does not exist.',
          );
        }
      }
      const before = (
        await trx
          .selectFrom('menu_item_modifier_groups')
          .select('group_id')
          .where('item_id', '=', itemId)
          .orderBy('position')
          .execute()
      ).map((r) => r.group_id);
      if (before.join() !== groupIds.join()) {
        await trx
          .deleteFrom('menu_item_modifier_groups')
          .where('item_id', '=', itemId)
          .execute();
        if (groupIds.length > 0) {
          await trx
            .insertInto('menu_item_modifier_groups')
            .values(
              groupIds.map((group_id, index) => ({
                tenant_id: actor.tenantId,
                item_id: itemId,
                group_id,
                position: index + 1,
              })),
            )
            .execute();
        }
        await this.menu.audit(trx, actor, 'menu.item_addons_changed', {
          itemId,
          name: item.name,
          added: groupIds.filter((g) => !before.includes(g)).length,
          removed: before.filter((g) => !groupIds.includes(g)).length,
        });
      }
      return (await this.menu.toItems(trx, [item]))[0];
    });
  }

  // --- Prices by outlet ------------------------------------------------------

  /** The menu price of an item and what each of the caller's outlets charges instead. */
  async getPrices(actor: AuthContext, itemId: string): Promise<ItemPrices> {
    return this.tenantDb.run(async (trx) => {
      const item = await this.menu.item(trx, itemId);
      const allowed = await this.outletAccess.outletIds(trx, actor);
      let outlets = trx
        .selectFrom('outlets')
        .select(['id', 'name'])
        .where('status', '=', 'active');
      if (allowed !== 'all') {
        if (allowed.length === 0) outlets = outlets.where('id', 'is', null);
        else outlets = outlets.where('id', 'in', allowed);
      }
      const [outletRows, variants, prices] = await Promise.all([
        outlets.orderBy('name').execute(),
        trx
          .selectFrom('menu_item_variants')
          .select(['id', 'name', 'price_paise'])
          .where('item_id', '=', itemId)
          .where('status', '=', 'active')
          .orderBy('position')
          .execute(),
        trx
          .selectFrom('menu_prices')
          .select(['outlet_id', 'variant_id', 'channel', 'price_paise'])
          .where('item_id', '=', itemId)
          .execute(),
      ]);
      return {
        itemId,
        name: item.name,
        pricePaise: item.price_paise,
        variants: variants.map((v) => ({
          id: v.id,
          name: v.name,
          pricePaise: v.price_paise,
        })),
        outlets: outletRows.map((outlet) => ({
          outletId: outlet.id,
          outletName: outlet.name,
          prices: prices
            .filter((p) => p.outlet_id === outlet.id)
            .map((p) => ({
              variantId: p.variant_id,
              channel: p.channel,
              pricePaise: p.price_paise,
            })),
        })),
      };
    });
  }

  /**
   * Sets or removes an outlet's own prices for an item. Only the prices named
   * are touched. New orders use the new price; orders and bills already made
   * keep theirs.
   */
  async setOutletPrices(
    actor: AuthContext,
    itemId: string,
    outletId: string,
    input: SetOutletPricesInput,
  ): Promise<ItemPrices> {
    await this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      const item = await this.menu.item(trx, itemId, true);
      const variants = await trx
        .selectFrom('menu_item_variants')
        .select(['id', 'name'])
        .where('item_id', '=', itemId)
        .execute();
      const outlet = await trx
        .selectFrom('outlets')
        .select('name')
        .where('id', '=', outletId)
        .executeTakeFirstOrThrow();

      const changes: {
        variant: string | null;
        channel: OrderChannel | null;
        from: number | null;
        to: number | null;
      }[] = [];
      for (const [index, price] of input.prices.entries()) {
        const variantId = price.variantId ?? null;
        const channel = price.channel ?? null;
        const variant = variantId
          ? variants.find((v) => v.id === variantId)
          : undefined;
        if (variantId && !variant) {
          throw fieldError(
            `prices.${index}.variantId`,
            'This variant does not belong to the item.',
          );
        }
        if (!variantId && variants.length > 0) {
          throw fieldError(
            `prices.${index}.variantId`,
            'This item is priced by variant. Name the variant.',
          );
        }
        let existing = trx
          .selectFrom('menu_prices')
          .select(['id', 'price_paise'])
          .where('outlet_id', '=', outletId)
          .where('item_id', '=', itemId);
        existing = variantId
          ? existing.where('variant_id', '=', variantId)
          : existing.where('variant_id', 'is', null);
        existing = channel
          ? existing.where('channel', '=', channel)
          : existing.where('channel', 'is', null);
        const row = await existing.executeTakeFirst();
        const from = row?.price_paise ?? null;
        if (from === price.pricePaise) continue;

        if (price.pricePaise === null) {
          await trx
            .deleteFrom('menu_prices')
            .where('id', '=', row!.id)
            .execute();
        } else if (row) {
          await trx
            .updateTable('menu_prices')
            .set({ price_paise: price.pricePaise })
            .where('id', '=', row.id)
            .execute();
        } else {
          await trx
            .insertInto('menu_prices')
            .values({
              tenant_id: actor.tenantId,
              outlet_id: outletId,
              item_id: itemId,
              variant_id: variantId,
              channel,
              price_paise: price.pricePaise,
            })
            .execute();
        }
        changes.push({
          variant: variant?.name ?? null,
          channel,
          from,
          to: price.pricePaise,
        });
      }
      if (changes.length > 0) {
        await this.menu.audit(trx, actor, 'menu.outlet_price_changed', {
          itemId,
          name: item.name,
          outletId,
          outletName: outlet.name,
          menuPricePaise: item.price_paise,
          prices: changes,
        });
      }
    });
    return this.getPrices(actor, itemId);
  }

  // --- Helpers ---------------------------------------------------------------

  private async groups(
    trx: Trx,
    id?: string,
    lock = false,
  ): Promise<ModifierGroup[]> {
    let query = trx.selectFrom('modifier_groups').selectAll();
    if (id) query = query.where('id', '=', id);
    if (lock) query = query.forUpdate();
    const rows = await query.orderBy('name').execute();
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const [options, used] = await Promise.all([
      trx
        .selectFrom('modifier_options')
        .selectAll()
        .where('group_id', 'in', ids)
        .orderBy('position')
        .orderBy('name')
        .execute(),
      trx
        .selectFrom('menu_item_modifier_groups')
        .innerJoin(
          'menu_items',
          'menu_items.id',
          'menu_item_modifier_groups.item_id',
        )
        .select('menu_item_modifier_groups.group_id')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('menu_item_modifier_groups.group_id', 'in', ids)
        .where('menu_items.archived_at', 'is', null)
        .groupBy('menu_item_modifier_groups.group_id')
        .execute(),
    ]);
    const usedBy = new Map(used.map((u) => [u.group_id, Number(u.n)]));
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      minSelect: row.min_select,
      maxSelect: row.max_select,
      status: row.status,
      options: options
        .filter((o) => o.group_id === row.id)
        .map((o) => ({
          id: o.id,
          name: o.name,
          pricePaise: o.price_paise,
          foodType: o.food_type,
          status: o.status,
        })),
      usedBy: usedBy.get(row.id) ?? 0,
    }));
  }
}
