import { Injectable } from '@nestjs/common';
import type { Transaction } from 'kysely';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException } from '../common/api-error.js';
import {
  businessDayEnd,
  localTime,
  withinHours,
} from '../common/business-time.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import type { Database, OrderChannel } from '../database/types.js';
import { OutletAccessService } from '../outlets/outlet-access.service.js';
import { OutletSettingsService } from '../outlets/outlet-settings.service.js';
import type {
  Item,
  OutletMenu,
  OutletMenuSetup,
  SetSwitchesInput,
} from './menu.schemas.js';
import { MenuService } from './menu.service.js';
import { type PriceOverride, resolvePrice } from './pricing.js';

type Trx = Transaction<Database>;
type Channel = OrderChannel | null;

const fieldError = (field: string, message: string) =>
  new ApiException(400, 'VALIDATION_FAILED', 'Request validation failed', [
    { field, message },
  ]);

interface OffRow {
  category_id: string | null;
  item_id: string | null;
  channel: OrderChannel | null;
}

/** Answers "is this switched off?" for one outlet. */
class Switches {
  constructor(private readonly rows: OffRow[]) {}
  /** Off for the whole outlet. */
  offForOutlet(kind: 'category' | 'item', id: string): boolean {
    return this.has(kind, id, null);
  }
  /** Off at exactly this level: the outlet when channel is null, else that channel. */
  offAt(kind: 'category' | 'item', id: string, channel: Channel): boolean {
    return this.has(kind, id, channel);
  }
  /** Not sold on this channel, for either reason. */
  off(kind: 'category' | 'item', id: string, channel: Channel): boolean {
    return (
      this.has(kind, id, null) ||
      (channel !== null && this.has(kind, id, channel))
    );
  }
  private has(
    kind: 'category' | 'item',
    id: string,
    channel: Channel,
  ): boolean {
    return this.rows.some(
      (r) =>
        (kind === 'category' ? r.category_id : r.item_id) === id &&
        r.channel === channel,
    );
  }
}

/**
 * The second layer of the menu: what one outlet sells, on which order
 * channel, at what price, and what it has run out of today.
 */
@Injectable()
export class OutletMenuService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly menu: MenuService,
    private readonly outletAccess: OutletAccessService,
    private readonly outletSettings: OutletSettingsService,
  ) {}

  /** Everything on the shared menu, with this outlet's switches and prices. */
  async setup(
    actor: AuthContext,
    outletId: string,
    channel: Channel,
  ): Promise<OutletMenuSetup> {
    await this.outletAccess.assert(actor, outletId);
    const { settings } = await this.outletSettings.getSettings(outletId);
    return this.tenantDb.run(async (trx) => {
      const outlet = await trx
        .selectFrom('outlets')
        .select(['id', 'name'])
        .where('id', '=', outletId)
        .executeTakeFirstOrThrow();
      const [categories, items, switches, prices, unavailable] =
        await Promise.all([
          trx
            .selectFrom('menu_categories')
            .select(['id', 'name'])
            .where('archived_at', 'is', null)
            .orderBy('position')
            .orderBy('name')
            .execute(),
          this.currentItems(trx),
          this.switches(trx, outletId),
          this.prices(trx, outletId),
          this.unavailable(trx, outletId),
        ]);
      const own = (itemId: string, variantId: string | null) =>
        prices.find(
          (p) =>
            p.itemId === itemId &&
            p.variantId === variantId &&
            p.channel === channel,
        )?.pricePaise ?? null;
      const price = (item: Item, variantId: string | null, menuPrice: number) =>
        resolvePrice(menuPrice, prices, {
          outletId,
          itemId: item.id,
          variantId,
          channel,
        }).pricePaise;

      return {
        outletId,
        outletName: outlet.name,
        orderTypes: settings.orderTypes,
        channel,
        categories: categories.map((c) => ({
          id: c.id,
          name: c.name,
          on: !switches.offAt('category', c.id, channel),
          offForOutlet:
            channel !== null && switches.offForOutlet('category', c.id),
        })),
        items: items.map((item) => {
          const sizes = item.variants.filter((v) => v.status === 'active');
          return {
            id: item.id,
            categoryId: item.categoryId,
            name: item.name,
            code: item.code,
            foodType: item.foodType,
            on: !switches.offAt('item', item.id, channel),
            offForOutlet:
              channel !== null && switches.offForOutlet('item', item.id),
            pricePaise: price(item, null, item.pricePaise),
            ownPricePaise: sizes.length > 0 ? null : own(item.id, null),
            variants: sizes.map((v) => ({
              id: v.id,
              name: v.name,
              pricePaise: price(item, v.id, v.pricePaise),
              ownPricePaise: own(item.id, v.id),
            })),
            unavailable: unavailable.has(item.id)
              ? { until: unavailable.get(item.id)?.toISOString() ?? null }
              : null,
          };
        }),
      };
    });
  }

  /** Switches categories and items on or off for an outlet, or for one channel there. */
  async setSwitches(
    actor: AuthContext,
    outletId: string,
    input: SetSwitchesInput,
  ): Promise<OutletMenuSetup> {
    const channel = input.channel ?? null;
    await this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      const outlet = await trx
        .selectFrom('outlets')
        .select('name')
        .where('id', '=', outletId)
        .forUpdate()
        .executeTakeFirstOrThrow();
      const names = new Map<string, string>();
      const check = async (
        table: 'menu_categories' | 'menu_items',
        field: 'categories' | 'items',
        ids: string[],
      ) => {
        if (ids.length === 0) return;
        const found = await trx
          .selectFrom(table)
          .select(['id', 'name'])
          .where('id', 'in', ids)
          .execute();
        if (found.length !== new Set(ids).size) {
          throw fieldError(field, 'Something in this list is not on the menu.');
        }
        for (const row of found) names.set(row.id, row.name);
      };
      await check(
        'menu_categories',
        'categories',
        (input.categories ?? []).map((c) => c.id),
      );
      await check(
        'menu_items',
        'items',
        (input.items ?? []).map((i) => i.id),
      );

      const before = await this.switches(trx, outletId);
      const turnedOff: string[] = [];
      const turnedOn: string[] = [];
      const apply = async (
        kind: 'category' | 'item',
        id: string,
        on: boolean,
      ) => {
        const isOff = before.offAt(kind, id, channel);
        if (on === !isOff) return;
        const column = kind === 'category' ? 'category_id' : 'item_id';
        if (on) {
          let remove = trx
            .deleteFrom('outlet_menu_off')
            .where('outlet_id', '=', outletId)
            .where(column, '=', id);
          remove = channel
            ? remove.where('channel', '=', channel)
            : remove.where('channel', 'is', null);
          await remove.execute();
          turnedOn.push(names.get(id) ?? id);
        } else {
          await trx
            .insertInto('outlet_menu_off')
            .values({
              tenant_id: actor.tenantId,
              outlet_id: outletId,
              [column]: id,
              channel,
            })
            .execute();
          turnedOff.push(names.get(id) ?? id);
        }
      };
      for (const c of input.categories ?? [])
        await apply('category', c.id, c.on);
      for (const i of input.items ?? []) await apply('item', i.id, i.on);

      if (turnedOn.length + turnedOff.length > 0) {
        await this.menu.audit(trx, actor, 'menu.outlet_menu_changed', {
          outletId,
          outletName: outlet.name,
          channel,
          switchedOn: turnedOn.length,
          switchedOff: turnedOff.length,
          // Enough to recognise the change without storing a whole menu.
          on: turnedOn.slice(0, 10),
          off: turnedOff.slice(0, 10),
        });
      }
    });
    return this.setup(actor, outletId, channel);
  }

  /** Makes this outlet sell exactly what another outlet sells, on every channel. */
  async copyFromOutlet(
    actor: AuthContext,
    outletId: string,
    fromOutletId: string,
  ): Promise<OutletMenuSetup> {
    if (outletId === fromOutletId) {
      throw fieldError(
        'fromOutletId',
        'Choose a different outlet to copy from.',
      );
    }
    await this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      await this.outletAccess.assertIn(trx, actor, fromOutletId);
      const outlets = await trx
        .selectFrom('outlets')
        .select(['id', 'name'])
        .where('id', 'in', [outletId, fromOutletId])
        .forUpdate()
        .execute();
      const source = await trx
        .selectFrom('outlet_menu_off')
        .select(['category_id', 'item_id', 'channel'])
        .where('outlet_id', '=', fromOutletId)
        .execute();
      await trx
        .deleteFrom('outlet_menu_off')
        .where('outlet_id', '=', outletId)
        .execute();
      if (source.length > 0) {
        await trx
          .insertInto('outlet_menu_off')
          .values(
            source.map((row) => ({
              tenant_id: actor.tenantId,
              outlet_id: outletId,
              ...row,
            })),
          )
          .execute();
      }
      await this.menu.audit(trx, actor, 'menu.outlet_menu_copied', {
        outletId,
        outletName: outlets.find((o) => o.id === outletId)?.name,
        fromOutletId,
        fromOutletName: outlets.find((o) => o.id === fromOutletId)?.name,
        switchedOff: source.length,
      });
    });
    return this.setup(actor, outletId, null);
  }

  /**
   * Makes one channel's menu the same as another's at this outlet: which
   * items are included and what they cost. Copying from "all" clears the
   * channel's own switches and prices.
   */
  async copyChannel(
    actor: AuthContext,
    outletId: string,
    from: Channel,
    to: OrderChannel,
  ): Promise<OutletMenuSetup> {
    await this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      const outlet = await trx
        .selectFrom('outlets')
        .select('name')
        .where('id', '=', outletId)
        .forUpdate()
        .executeTakeFirstOrThrow();
      await trx
        .deleteFrom('outlet_menu_off')
        .where('outlet_id', '=', outletId)
        .where('channel', '=', to)
        .execute();
      await trx
        .deleteFrom('menu_prices')
        .where('outlet_id', '=', outletId)
        .where('channel', '=', to)
        .execute();
      if (from) {
        const [offs, prices] = await Promise.all([
          trx
            .selectFrom('outlet_menu_off')
            .select(['category_id', 'item_id'])
            .where('outlet_id', '=', outletId)
            .where('channel', '=', from)
            .execute(),
          trx
            .selectFrom('menu_prices')
            .select(['item_id', 'variant_id', 'price_paise'])
            .where('outlet_id', '=', outletId)
            .where('channel', '=', from)
            .execute(),
        ]);
        if (offs.length > 0) {
          await trx
            .insertInto('outlet_menu_off')
            .values(
              offs.map((row) => ({
                tenant_id: actor.tenantId,
                outlet_id: outletId,
                channel: to,
                ...row,
              })),
            )
            .execute();
        }
        if (prices.length > 0) {
          await trx
            .insertInto('menu_prices')
            .values(
              prices.map((row) => ({
                tenant_id: actor.tenantId,
                outlet_id: outletId,
                channel: to,
                ...row,
              })),
            )
            .execute();
        }
      }
      await this.menu.audit(trx, actor, 'menu.channel_menu_copied', {
        outletId,
        outletName: outlet.name,
        from,
        to,
      });
    });
    return this.setup(actor, outletId, to);
  }

  /** The menu a billing screen shows: only what this outlet sells on this channel. */
  async outletMenu(
    actor: AuthContext,
    outletId: string,
    channel: Channel,
    now = new Date(),
  ): Promise<OutletMenu> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      const outlet = await trx
        .selectFrom('outlets')
        .select(['timezone'])
        .where('id', '=', outletId)
        .executeTakeFirstOrThrow();
      const [categories, items, switches, prices, unavailable, groups] =
        await Promise.all([
          trx
            .selectFrom('menu_categories')
            .select(['id', 'name', 'description'])
            .where('archived_at', 'is', null)
            .where('status', '=', 'active')
            .orderBy('position')
            .orderBy('name')
            .execute(),
          this.currentItems(trx),
          this.switches(trx, outletId),
          this.prices(trx, outletId),
          this.unavailable(trx, outletId, now),
          this.groups(trx),
        ]);
      const clock = localTime(now, outlet.timezone).time;
      const price = (
        itemId: string,
        variantId: string | null,
        menuPrice: number,
      ) =>
        resolvePrice(menuPrice, prices, {
          outletId,
          itemId,
          variantId,
          channel,
        }).pricePaise;

      return {
        outletId,
        channel,
        categories: categories
          .filter((c) => !switches.off('category', c.id, channel))
          .map((category) => ({
            id: category.id,
            name: category.name,
            description: category.description,
            items: items
              .filter(
                (item) =>
                  item.categoryId === category.id &&
                  item.sellable &&
                  !switches.off('item', item.id, channel),
              )
              .map((item) => {
                const soldOut = unavailable.has(item.id);
                const servedNow =
                  !item.availableFrom ||
                  !item.availableTo ||
                  withinHours(clock, item.availableFrom, item.availableTo);
                return {
                  id: item.id,
                  name: item.name,
                  code: item.code,
                  description: item.description,
                  foodType: item.foodType,
                  image: item.image,
                  pricePaise: price(item.id, null, item.pricePaise),
                  tax: item.tax,
                  hsnCode: item.hsnCode,
                  variants: item.variants
                    .filter((v) => v.status === 'active')
                    .map((v) => ({
                      id: v.id,
                      name: v.name,
                      pricePaise: price(item.id, v.id, v.pricePaise),
                      isDefault: v.isDefault,
                    })),
                  modifierGroups: item.modifierGroupIds.flatMap((groupId) => {
                    const group = groups.get(groupId);
                    return group ? [group] : [];
                  }),
                  available: !soldOut && servedNow,
                  unavailableReason: soldOut
                    ? ('sold_out' as const)
                    : servedNow
                      ? null
                      : ('not_served_now' as const),
                  availableAgainAt: soldOut
                    ? (unavailable.get(item.id)?.toISOString() ?? null)
                    : null,
                };
              }),
          }))
          // A category with nothing to sell here is not shown.
          .filter((category) => category.items.length > 0),
      };
    });
  }

  /** Marks an item as run out at an outlet, or back in stock. */
  async setAvailability(
    actor: AuthContext,
    outletId: string,
    itemId: string,
    available: boolean,
    untilEndOfDay: boolean,
    now = new Date(),
  ): Promise<{ itemId: string; available: boolean; until: string | null }> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      const item = await this.menu.item(trx, itemId);
      const outlet = await trx
        .selectFrom('outlets')
        .select(['name', 'timezone', 'business_day_start'])
        .where('id', '=', outletId)
        .executeTakeFirstOrThrow();
      const existing = await trx
        .selectFrom('outlet_item_unavailable')
        .select('until')
        .where('outlet_id', '=', outletId)
        .where('item_id', '=', itemId)
        .forUpdate()
        .executeTakeFirst();
      const wasOut = Boolean(
        existing && (!existing.until || existing.until > now),
      );

      if (available) {
        if (existing) {
          await trx
            .deleteFrom('outlet_item_unavailable')
            .where('outlet_id', '=', outletId)
            .where('item_id', '=', itemId)
            .execute();
        }
        if (wasOut) {
          await this.menu.audit(trx, actor, 'menu.item_available', {
            itemId,
            name: item.name,
            outletId,
            outletName: outlet.name,
          });
        }
        return { itemId, available: true, until: null };
      }

      const until = untilEndOfDay
        ? businessDayEnd(now, outlet.timezone, outlet.business_day_start)
        : null;
      await trx
        .insertInto('outlet_item_unavailable')
        .values({
          tenant_id: actor.tenantId,
          outlet_id: outletId,
          item_id: itemId,
          until,
          set_by: actor.userId,
        })
        .onConflict((oc) =>
          oc
            .columns(['outlet_id', 'item_id'])
            .doUpdateSet({ until, set_by: actor.userId, created_at: now }),
        )
        .execute();
      const same =
        wasOut &&
        (existing?.until?.getTime() ?? null) === (until?.getTime() ?? null);
      if (!same) {
        await this.menu.audit(trx, actor, 'menu.item_unavailable', {
          itemId,
          name: item.name,
          outletId,
          outletName: outlet.name,
          until: until?.toISOString() ?? null,
        });
      }
      return { itemId, available: false, until: until?.toISOString() ?? null };
    });
  }

  // --- Helpers ---------------------------------------------------------------

  /** Every item that is not archived, in menu order, with tax and sizes. */
  private async currentItems(trx: Trx): Promise<Item[]> {
    const rows = await trx
      .selectFrom('menu_items')
      .innerJoin(
        'menu_categories',
        'menu_categories.id',
        'menu_items.category_id',
      )
      .selectAll('menu_items')
      .where('menu_items.archived_at', 'is', null)
      .where('menu_categories.archived_at', 'is', null)
      .orderBy('menu_items.position')
      .orderBy('menu_items.name')
      .execute();
    return this.menu.toItems(trx, rows);
  }

  private async switches(trx: Trx, outletId: string): Promise<Switches> {
    return new Switches(
      await trx
        .selectFrom('outlet_menu_off')
        .select(['category_id', 'item_id', 'channel'])
        .where('outlet_id', '=', outletId)
        .execute(),
    );
  }

  private async prices(trx: Trx, outletId: string): Promise<PriceOverride[]> {
    const rows = await trx
      .selectFrom('menu_prices')
      .select(['item_id', 'variant_id', 'channel', 'price_paise'])
      .where('outlet_id', '=', outletId)
      .execute();
    return rows.map((r) => ({
      outletId,
      itemId: r.item_id,
      variantId: r.variant_id,
      channel: r.channel,
      pricePaise: r.price_paise,
    }));
  }

  /** Items that have run out, with when each comes back (null: until told). */
  private async unavailable(
    trx: Trx,
    outletId: string,
    now = new Date(),
  ): Promise<Map<string, Date | null>> {
    const rows = await trx
      .selectFrom('outlet_item_unavailable')
      .select(['item_id', 'until'])
      .where('outlet_id', '=', outletId)
      .execute();
    // A row whose time has passed no longer counts; it is replaced or
    // removed the next time the item is switched.
    return new Map(
      rows
        .filter((r) => !r.until || r.until > now)
        .map((r) => [r.item_id, r.until]),
    );
  }

  /** The add-on groups that are on, with their options on sale. */
  private async groups(trx: Trx) {
    const [groups, options] = await Promise.all([
      trx
        .selectFrom('modifier_groups')
        .selectAll()
        .where('status', '=', 'active')
        .execute(),
      trx
        .selectFrom('modifier_options')
        .selectAll()
        .where('status', '=', 'active')
        .orderBy('position')
        .orderBy('name')
        .execute(),
    ]);
    return new Map(
      groups.map((g) => [
        g.id,
        {
          id: g.id,
          name: g.name,
          minSelect: g.min_select,
          maxSelect: g.max_select,
          options: options
            .filter((o) => o.group_id === g.id)
            .map((o) => ({
              id: o.id,
              name: o.name,
              pricePaise: o.price_paise,
              foodType: o.food_type,
            })),
        },
      ]),
    );
  }
}
