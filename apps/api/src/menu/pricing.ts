import type { OrderChannel } from '../database/types.js';

/** A price set for one outlet, and optionally for one channel there. */
export interface PriceOverride {
  outletId: string;
  itemId: string;
  variantId: string | null;
  channel: OrderChannel | null;
  pricePaise: number;
}

/**
 * What an item (or one of its variants) costs at an outlet on a channel.
 * The most specific price wins: the outlet's price for that channel, then
 * the outlet's price, then the menu price.
 */
export function resolvePrice(
  menuPricePaise: number,
  overrides: readonly PriceOverride[],
  where: {
    outletId: string;
    itemId: string;
    variantId: string | null;
    channel: OrderChannel | null;
  },
): { pricePaise: number; source: 'channel' | 'outlet' | 'menu' } {
  const mine = overrides.filter(
    (o) =>
      o.outletId === where.outletId &&
      o.itemId === where.itemId &&
      o.variantId === where.variantId,
  );
  const forChannel =
    where.channel && mine.find((o) => o.channel === where.channel);
  if (forChannel)
    return { pricePaise: forChannel.pricePaise, source: 'channel' };
  const forOutlet = mine.find((o) => o.channel === null);
  if (forOutlet) return { pricePaise: forOutlet.pricePaise, source: 'outlet' };
  return { pricePaise: menuPricePaise, source: 'menu' };
}
