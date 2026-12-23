import {
  accessFor,
  canChange,
  ENTITLEMENT_KEYS,
  readEntitlements,
} from './entitlements.js';
import {
  daysUntil,
  gstFor,
  periodEnd,
  platformInvoiceNumber,
  upgradeCharge,
} from './subscription-calc.js';

const at = (iso: string) => new Date(iso);

describe('billing periods', () => {
  it('end one month or one year later, at the same time of day', () => {
    expect(periodEnd(at('2026-12-23T10:30:00Z'), 'monthly')).toEqual(
      at('2027-01-23T10:30:00Z'),
    );
    expect(periodEnd(at('2026-12-23T10:30:00Z'), 'yearly')).toEqual(
      at('2027-12-23T10:30:00Z'),
    );
  });

  it('end on the last day when the next month is shorter', () => {
    expect(periodEnd(at('2027-01-31T00:00:00Z'), 'monthly')).toEqual(
      at('2027-02-28T00:00:00Z'),
    );
    expect(periodEnd(at('2028-02-29T00:00:00Z'), 'yearly')).toEqual(
      at('2029-02-28T00:00:00Z'),
    );
  });
});

describe('GST on a subscription', () => {
  it('is two equal halves inside the state and one IGST outside it', () => {
    expect(gstFor(199_900, 1800, true)).toEqual({
      taxablePaise: 199_900,
      cgstPaise: 17_991,
      sgstPaise: 17_991,
      igstPaise: 0,
      totalPaise: 235_882,
    });
    expect(gstFor(199_900, 1800, false)).toEqual({
      taxablePaise: 199_900,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 35_982,
      totalPaise: 235_882,
    });
  });

  it('always adds up, whatever the amount', () => {
    for (const amount of [1, 3, 99, 101, 33_333, 99_900, 349_901, 1_234_567]) {
      for (const sameState of [true, false]) {
        const tax = gstFor(amount, 1800, sameState);
        expect(
          tax.taxablePaise + tax.cgstPaise + tax.sgstPaise + tax.igstPaise,
        ).toBe(tax.totalPaise);
        expect(tax.cgstPaise).toBe(tax.sgstPaise);
      }
    }
  });

  it('takes the tax out of a price that already includes it', () => {
    const tax = gstFor(118_000, 1800, false, true);
    expect(tax).toMatchObject({
      taxablePaise: 100_000,
      igstPaise: 18_000,
      totalPaise: 118_000,
    });
  });

  it('refuses an amount that is not whole paise', () => {
    expect(() => gstFor(10.5, 1800, true)).toThrow(RangeError);
    expect(() => gstFor(-1, 1800, true)).toThrow(RangeError);
  });
});

describe('upgrade in the middle of a period', () => {
  const period = {
    start: at('2026-12-01T00:00:00Z'),
    end: at('2026-12-31T00:00:00Z'),
  };

  it('charges the difference for the days that are left', () => {
    // 15 of 30 days left, difference Rs 1,500.
    expect(
      upgradeCharge(199_900, 349_900, period, at('2026-12-16T00:00:00Z')),
    ).toBe(75_000);
    expect(
      upgradeCharge(199_900, 349_900, period, at('2026-12-01T00:00:00Z')),
    ).toBe(150_000);
  });

  it('is nothing once the period is over, and never negative', () => {
    expect(
      upgradeCharge(199_900, 349_900, period, at('2027-01-05T00:00:00Z')),
    ).toBe(0);
    expect(
      upgradeCharge(349_900, 199_900, period, at('2026-12-16T00:00:00Z')),
    ).toBe(0);
  });
});

describe('days left', () => {
  it('counts a part of a day as a day and never goes below zero', () => {
    const now = at('2026-12-23T10:00:00Z');
    expect(daysUntil(at('2026-12-23T11:00:00Z'), now)).toBe(1);
    expect(daysUntil(at('2026-12-26T10:00:00Z'), now)).toBe(3);
    expect(daysUntil(at('2026-12-20T10:00:00Z'), now)).toBe(0);
  });
});

describe('platform invoice numbers', () => {
  it('fit in the 16 characters GST allows', () => {
    expect(platformInvoiceNumber('2627', 1)).toBe('RMS/2627/000001');
    expect(platformInvoiceNumber('2627', 999_999)).toHaveLength(15);
    expect(() => platformInvoiceNumber('2627', 1_000_000)).toThrow(RangeError);
  });
});

describe('what a status allows', () => {
  it('keeps a restaurant working through trial, paid time and grace', () => {
    expect(accessFor('trial')).toBe('full');
    expect(accessFor('active')).toBe('full');
    expect(accessFor('grace')).toBe('full');
    expect(accessFor('restricted')).toBe('read_only');
    expect(accessFor('cancelled')).toBe('read_only');
    expect(accessFor('pending')).toBe('read_only');
  });

  it('refuses changes that make no sense', () => {
    expect(canChange('trial', 'active')).toBe(true);
    expect(canChange('active', 'grace')).toBe(true);
    expect(canChange('grace', 'restricted')).toBe(true);
    expect(canChange('cancelled', 'trial')).toBe(false);
    expect(canChange('active', 'trial')).toBe(false);
    expect(canChange('pending', 'grace')).toBe(false);
  });
});

describe('plan contents', () => {
  it('reads features and limits, with null as "no limit"', () => {
    const read = readEntitlements([
      { key: 'inventory', value: true },
      { key: 'recipes', value: false },
      { key: 'outlets', value: 3 },
      { key: 'staff', value: null },
    ]);
    expect(read.features).toMatchObject({
      inventory: true,
      recipes: false,
      purchasing: false,
    });
    expect(read.limits).toEqual({ outlets: 3, staff: null, menu_items: 0 });
    expect(read.missing.sort()).toEqual([
      'kitchen_display',
      'menu_items',
      'purchasing',
    ]);
  });

  it('is complete only when every key has a value', () => {
    const all = ENTITLEMENT_KEYS.map((key) => ({
      key,
      value: true as unknown,
    }));
    expect(readEntitlements(all).missing).toEqual([]);
  });
});
