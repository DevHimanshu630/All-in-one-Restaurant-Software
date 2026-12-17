import { type PriceOverride, resolvePrice } from './pricing.js';

const at = (
  channel: PriceOverride['channel'],
  variantId: string | null = null,
) => ({
  outletId: 'andheri',
  itemId: 'pbm',
  variantId,
  channel,
});
const override = (
  pricePaise: number,
  channel: PriceOverride['channel'] = null,
  extra: Partial<PriceOverride> = {},
): PriceOverride => ({
  outletId: 'andheri',
  itemId: 'pbm',
  variantId: null,
  channel,
  pricePaise,
  ...extra,
});

describe('resolvePrice', () => {
  it('uses the menu price when the outlet has none of its own', () => {
    expect(resolvePrice(24900, [], at('dine_in'))).toEqual({
      pricePaise: 24900,
      source: 'menu',
    });
  });

  it('prefers the outlet price, and the channel price over that', () => {
    const overrides = [override(26900), override(28900, 'delivery')];
    expect(resolvePrice(24900, overrides, at('dine_in'))).toEqual({
      pricePaise: 26900,
      source: 'outlet',
    });
    expect(resolvePrice(24900, overrides, at('delivery'))).toEqual({
      pricePaise: 28900,
      source: 'channel',
    });
    expect(resolvePrice(24900, overrides, at(null)).pricePaise).toBe(26900);
  });

  it('falls back to the menu price for a channel when only another channel is priced', () => {
    expect(
      resolvePrice(24900, [override(28900, 'delivery')], at('takeaway')),
    ).toEqual({ pricePaise: 24900, source: 'menu' });
  });

  it('keeps outlets, items and variants apart', () => {
    const overrides = [
      override(1, null, { outletId: 'bandra' }),
      override(2, null, { itemId: 'dal' }),
      override(3, null, { variantId: 'half' }),
    ];
    expect(resolvePrice(24900, overrides, at(null)).source).toBe('menu');
    expect(resolvePrice(14900, overrides, at(null, 'half')).pricePaise).toBe(3);
  });

  it('allows an outlet price of zero', () => {
    expect(resolvePrice(24900, [override(0)], at(null))).toEqual({
      pricePaise: 0,
      source: 'outlet',
    });
  });
});
