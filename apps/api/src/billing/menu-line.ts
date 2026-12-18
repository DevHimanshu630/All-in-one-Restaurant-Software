import { ApiException } from '../common/api-error.js';
import type { OrderChannel } from '../database/types.js';
import type { OutletMenu } from '../menu/menu.schemas.js';

export interface ModifierSnapshot {
  groupId: string;
  groupName: string;
  optionId: string;
  name: string;
  pricePaise: number;
}

/** What is asked for when an item goes on a bill or an order. */
export interface MenuLineInput {
  itemId: string;
  variantId?: string | null;
  modifiers?: { groupId: string; optionIds: string[] }[];
}

const ORDER_TYPE_WORDS: Record<OrderChannel, string> = {
  dine_in: 'dine-in',
  takeaway: 'takeaway',
  delivery: 'delivery',
};
const fieldError = (field: string, message: string) =>
  new ApiException(400, 'VALIDATION_FAILED', 'Request validation failed', [
    { field, message },
  ]);

/**
 * Checks an item against the outlet's menu for an order type and works out
 * what goes on the line: it must be sold there and available now, a size is
 * needed when it comes in sizes, and each add-on group's limits are kept.
 * The same rules for a bill and for an order.
 */
export function resolveMenuLine(
  menu: OutletMenu,
  orderType: OrderChannel,
  input: MenuLineInput,
) {
  const item = menu.categories
    .flatMap((c) => c.items)
    .find((i) => i.id === input.itemId);
  if (!item) {
    throw fieldError(
      'itemId',
      `This item is not on the ${ORDER_TYPE_WORDS[orderType]} menu of this outlet.`,
    );
  }
  if (!item.available) {
    throw new ApiException(
      409,
      'ITEM_UNAVAILABLE',
      item.unavailableReason === 'sold_out'
        ? `${item.name} is sold out.`
        : `${item.name} is not served at this hour.`,
    );
  }

  let basePrice = item.pricePaise;
  let variant: (typeof item.variants)[number] | undefined;
  if (item.variants.length > 0) {
    variant = item.variants.find((v) => v.id === input.variantId);
    if (!variant)
      throw fieldError('variantId', `Choose a size for ${item.name}.`);
    basePrice = variant.pricePaise;
  } else if (input.variantId) {
    throw fieldError('variantId', `${item.name} does not come in sizes.`);
  }

  const chosen = new Map(
    (input.modifiers ?? []).map((m) => [m.groupId, [...new Set(m.optionIds)]]),
  );
  for (const groupId of chosen.keys()) {
    if (!item.modifierGroups.some((g) => g.id === groupId)) {
      throw fieldError(
        'modifiers',
        'One of these add-ons is not offered with this item.',
      );
    }
  }
  const modifiers: ModifierSnapshot[] = [];
  for (const group of item.modifierGroups) {
    const optionIds = chosen.get(group.id) ?? [];
    const options = optionIds.map((optionId) =>
      group.options.find((o) => o.id === optionId),
    );
    if (options.some((o) => !o)) {
      throw fieldError(
        'modifiers',
        `One of the choices for ${group.name} is not on sale.`,
      );
    }
    if (optionIds.length < group.minSelect) {
      throw fieldError(
        'modifiers',
        group.minSelect === 1
          ? `Choose ${group.name}.`
          : `Choose at least ${group.minSelect} for ${group.name}.`,
      );
    }
    if (optionIds.length > group.maxSelect) {
      throw fieldError(
        'modifiers',
        `Choose at most ${group.maxSelect} for ${group.name}.`,
      );
    }
    // Kept in the order the outlet lists them, whatever order they were ticked in.
    for (const option of group.options) {
      if (optionIds.includes(option.id)) {
        modifiers.push({
          groupId: group.id,
          groupName: group.name,
          optionId: option.id,
          name: option.name,
          pricePaise: option.pricePaise,
        });
      }
    }
  }
  const unitPrice =
    basePrice + modifiers.reduce((sum, m) => sum + m.pricePaise, 0);
  const mergeKey = [
    item.id,
    variant?.id ?? '',
    modifiers.map((m) => m.optionId).join(','),
  ].join('|');
  return { item, variant, modifiers, unitPrice, mergeKey };
}
