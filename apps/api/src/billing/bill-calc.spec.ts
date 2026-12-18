import {
  allocate,
  type CalcInput,
  type CalcLine,
  calculateBill,
  discountAmount,
  discountShareBps,
  percentOf,
} from './bill-calc.js';

const line = (
  id: string,
  unitPricePaise: number,
  quantity = 1,
  taxRateBps = 500,
  extra: Partial<CalcLine> = {},
): CalcLine => ({ id, unitPricePaise, quantity, taxRateBps, ...extra });

const bill = (
  lines: CalcLine[],
  extra: Partial<CalcInput> = {},
): CalcInput => ({
  lines,
  serviceChargeBps: 0,
  pricesIncludeTax: false,
  chargeTax: true,
  roundToRupee: false,
  ...extra,
});

describe('bill arithmetic', () => {
  it('rounds half a paisa up', () => {
    expect(percentOf(24900, 500)).toBe(1245);
    expect(percentOf(999, 250)).toBe(25); // 24.975
    expect(percentOf(10, 500)).toBe(1); // 0.5
    expect(percentOf(9, 500)).toBe(0); // 0.45
    expect(percentOf(0, 1800)).toBe(0);
  });

  it('never discounts below zero or above the amount', () => {
    expect(discountAmount(10000, { type: 'percent', value: 1000 })).toBe(1000);
    expect(discountAmount(10000, { type: 'amount', value: 2500 })).toBe(2500);
    expect(discountAmount(10000, { type: 'amount', value: 25000 })).toBe(10000);
    expect(discountAmount(10000, { type: 'percent', value: 20000 })).toBe(
      10000,
    );
    expect(discountAmount(10000, { type: 'amount', value: -5 })).toBe(0);
    expect(discountAmount(10000, null)).toBe(0);
  });

  it('splits an amount without losing a paisa', () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocate(1000, [24900, 19900, 3000])).toEqual([521, 416, 63]);
    expect(allocate(1, [5, 5])).toEqual([1, 0]);
    expect(allocate(500, [0, 0])).toEqual([0, 0]);
    expect(allocate(0, [3, 4])).toEqual([0, 0]);
    for (const total of [1, 7, 99, 12345]) {
      const parts = allocate(total, [333, 1, 4567, 89, 250]);
      expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
    }
  });

  it('adds GST on top, with equal CGST and SGST', () => {
    const result = calculateBill(bill([line('a', 24900, 2), line('b', 19900)]));
    expect(result.grossPaise).toBe(69700);
    expect(result.lines[0]).toMatchObject({
      grossPaise: 49800,
      taxablePaise: 49800,
      cgstPaise: 1245,
      sgstPaise: 1245,
      totalPaise: 52290,
    });
    // 19900 × 2.5% = 497.5 → 498 each
    expect(result.lines[1]).toMatchObject({ cgstPaise: 498, sgstPaise: 498 });
    expect(result.cgstPaise).toBe(result.sgstPaise);
    expect(result.totalPaise).toBe(69700 + 2 * (1245 + 498));
    expect(result.roundOffPaise).toBe(0);
  });

  it('groups tax by rate, lowest first', () => {
    const result = calculateBill(
      bill([
        line('a', 10000, 1, 1800),
        line('b', 20000, 1, 500),
        line('c', 5000, 2, 500),
        line('d', 4000, 1, 0),
      ]),
    );
    expect(result.taxGroups).toEqual([
      { rateBps: 0, taxablePaise: 4000, cgstPaise: 0, sgstPaise: 0 },
      { rateBps: 500, taxablePaise: 30000, cgstPaise: 750, sgstPaise: 750 },
      { rateBps: 1800, taxablePaise: 10000, cgstPaise: 900, sgstPaise: 900 },
    ]);
    const cgst = result.taxGroups.reduce((a, g) => a + g.cgstPaise, 0);
    expect(cgst).toBe(result.cgstPaise);
    expect(result.totalPaise).toBe(44000 + 2 * 1650);
  });

  it('takes GST out of prices that already include it', () => {
    const result = calculateBill(
      bill([line('a', 10500)], { pricesIncludeTax: true }),
    );
    expect(result.lines[0]).toMatchObject({
      taxablePaise: 10000,
      cgstPaise: 250,
      sgstPaise: 250,
      totalPaise: 10500,
    });
    expect(result.totalPaise).toBe(10500);
    // A price that does not divide evenly still adds back up exactly.
    const odd = calculateBill(
      bill([line('a', 24900, 1, 1800)], { pricesIncludeTax: true }),
    );
    expect(odd.taxablePaise + odd.cgstPaise + odd.sgstPaise).toBe(24900);
    expect(odd.cgstPaise).toBe(odd.sgstPaise);
  });

  it('charges no GST at an outlet that is not a regular taxpayer', () => {
    for (const pricesIncludeTax of [true, false]) {
      const result = calculateBill(
        bill([line('a', 24900, 2)], { chargeTax: false, pricesIncludeTax }),
      );
      expect(result).toMatchObject({
        cgstPaise: 0,
        sgstPaise: 0,
        totalPaise: 49800,
        taxGroups: [],
      });
    }
  });

  it('applies an item discount before GST', () => {
    const result = calculateBill(
      bill([
        line('a', 20000, 1, 500, {
          discount: { type: 'percent', value: 1000 },
        }),
        line('b', 10000),
      ]),
    );
    expect(result.lines[0]).toMatchObject({
      grossPaise: 20000,
      itemDiscountPaise: 2000,
      taxablePaise: 18000,
      cgstPaise: 450,
    });
    expect(result.itemDiscountPaise).toBe(2000);
    expect(result.totalPaise).toBe(28000 + 2 * (450 + 250));
  });

  it('spreads a bill discount over the lines exactly', () => {
    const result = calculateBill(
      bill([line('a', 24900), line('b', 19900), line('c', 3000)], {
        billDiscount: { type: 'amount', value: 1000 },
      }),
    );
    expect(result.lines.map((l) => l.billDiscountPaise)).toEqual([
      521, 416, 63,
    ]);
    expect(result.billDiscountPaise).toBe(1000);
    expect(result.taxablePaise).toBe(47800 - 1000);
    // A percentage bill discount works on what is left after item discounts.
    const both = calculateBill(
      bill(
        [
          line('a', 20000, 1, 500, {
            discount: { type: 'amount', value: 5000 },
          }),
          line('b', 5000),
        ],
        {
          billDiscount: { type: 'percent', value: 1000 },
        },
      ),
    );
    expect(both.itemDiscountPaise).toBe(5000);
    expect(both.billDiscountPaise).toBe(2000);
    expect(both.lines.map((l) => l.billDiscountPaise)).toEqual([1500, 500]);
    expect(both.taxablePaise).toBe(18000);
  });

  it('adds the service charge after discounts and taxes it with the items', () => {
    const result = calculateBill(
      bill([line('a', 20000, 1, 500), line('b', 10000, 1, 1800)], {
        billDiscount: { type: 'percent', value: 1000 },
        serviceChargeBps: 1000,
      }),
    );
    // 30000 − 3000 = 27000; service charge 10% = 2700, split 1800 / 900.
    expect(result.serviceChargePaise).toBe(2700);
    expect(result.lines.map((l) => l.serviceChargePaise)).toEqual([1800, 900]);
    expect(result.lines.map((l) => l.taxablePaise)).toEqual([19800, 9900]);
    expect(result.lines.map((l) => l.cgstPaise)).toEqual([495, 891]);
    expect(result.totalPaise).toBe(29700 + 2 * (495 + 891));
  });

  it('rounds the total to the nearest rupee when asked', () => {
    const up = calculateBill(bill([line('a', 24900)], { roundToRupee: true }));
    // CGST and SGST are 622.5 paise each, so 623 each: 24900 + 1246 = 26146 → 26100
    expect(up).toMatchObject({ roundOffPaise: -46, totalPaise: 26100 });
    const half = calculateBill(
      bill([line('a', 1000, 1, 1000)], { roundToRupee: true }),
    );
    // 1000 + 100 = 1100, already whole
    expect(half.roundOffPaise).toBe(0);
    const fifty = calculateBill(
      bill([line('a', 10050, 1, 0)], { roundToRupee: true }),
    );
    expect(fifty).toMatchObject({ roundOffPaise: 50, totalPaise: 10100 });
  });

  it('counts nothing for a voided line', () => {
    const result = calculateBill(
      bill([line('a', 24900), line('b', 19900, 3, 500, { void: true })], {
        billDiscount: { type: 'amount', value: 900 },
      }),
    );
    expect(result.grossPaise).toBe(24900);
    expect(result.lines[1]).toMatchObject({
      grossPaise: 0,
      totalPaise: 0,
      billDiscountPaise: 0,
    });
    expect(result.lines[0].billDiscountPaise).toBe(900);
  });

  it('handles an empty bill and a fully discounted one', () => {
    expect(calculateBill(bill([]))).toMatchObject({
      grossPaise: 0,
      totalPaise: 0,
      taxGroups: [],
    });
    const free = calculateBill(
      bill([line('a', 5000)], {
        billDiscount: { type: 'percent', value: 10000 },
        serviceChargeBps: 1000,
      }),
    );
    expect(free).toMatchObject({
      billDiscountPaise: 5000,
      serviceChargePaise: 0,
      cgstPaise: 0,
      totalPaise: 0,
    });
  });

  it('keeps every total equal to the sum of its lines', () => {
    const lines = [
      line('a', 33333, 3, 500, { discount: { type: 'percent', value: 750 } }),
      line('b', 9999, 7, 1800),
      line('c', 1, 1, 1200),
      line('d', 45050, 2, 0, { discount: { type: 'amount', value: 1234 } }),
    ];
    for (const pricesIncludeTax of [true, false]) {
      const r = calculateBill(
        bill(lines, {
          billDiscount: { type: 'percent', value: 1250 },
          serviceChargeBps: 750,
          pricesIncludeTax,
        }),
      );
      const sum = (pick: (l: (typeof r.lines)[number]) => number) =>
        r.lines.reduce((a, l) => a + pick(l), 0);
      expect(sum((l) => l.billDiscountPaise)).toBe(r.billDiscountPaise);
      expect(sum((l) => l.serviceChargePaise)).toBe(r.serviceChargePaise);
      expect(sum((l) => l.taxablePaise)).toBe(r.taxablePaise);
      expect(r.cgstPaise).toBe(r.sgstPaise);
      expect(sum((l) => l.totalPaise)).toBe(r.totalPaise - r.roundOffPaise);
      for (const l of r.lines)
        expect(l.taxablePaise + l.cgstPaise + l.sgstPaise).toBe(l.totalPaise);
    }
  });

  it('measures the discount given, for the cashier limit', () => {
    const r = calculateBill(
      bill(
        [
          line('a', 10000, 1, 500, {
            discount: { type: 'percent', value: 500 },
          }),
        ],
        {
          billDiscount: { type: 'amount', value: 500 },
        },
      ),
    );
    expect(discountShareBps(r)).toBe(1000);
    expect(discountShareBps(calculateBill(bill([])))).toBe(0);
  });

  describe('extra charge', () => {
    const base = {
      lines: [{ id: 'a', unitPricePaise: 10000, quantity: 1, taxRateBps: 500 }],
      serviceChargeBps: 1000,
      pricesIncludeTax: false,
      chargeTax: true,
      roundToRupee: false,
    };

    it('adds a fixed charge with its own GST, outside discounts and service charge', () => {
      const bill = calculateBill({
        ...base,
        billDiscount: { type: 'percent', value: 1000 },
        extraCharge: { amountPaise: 3000, taxRateBps: 1800 },
      });
      // Food: 100 - 10 = 90, + 9 service charge = 99, GST 5% = 4.96 (2.48 + 2.48).
      expect(bill.serviceChargePaise).toBe(900);
      expect(bill.charge).toEqual({
        amountPaise: 3000,
        taxablePaise: 3000,
        cgstPaise: 270,
        sgstPaise: 270,
        totalPaise: 3540,
      });
      expect(bill.taxGroups).toEqual([
        { rateBps: 500, taxablePaise: 9900, cgstPaise: 248, sgstPaise: 248 },
        { rateBps: 1800, taxablePaise: 3000, cgstPaise: 270, sgstPaise: 270 },
      ]);
      expect(bill.totalPaise).toBe(9900 + 496 + 3540);
      expect(bill.cgstPaise + bill.sgstPaise).toBe(496 + 540);
    });

    it('shares a GST rate with the food when they are the same', () => {
      const bill = calculateBill({
        ...base,
        serviceChargeBps: 0,
        extraCharge: { amountPaise: 2000, taxRateBps: 500 },
      });
      expect(bill.taxGroups).toEqual([
        { rateBps: 500, taxablePaise: 12000, cgstPaise: 300, sgstPaise: 300 },
      ]);
      expect(bill.totalPaise).toBe(12600);
    });

    it('takes GST out of the charge when prices include it, and charges none where none is charged', () => {
      const inclusive = calculateBill({
        ...base,
        serviceChargeBps: 0,
        pricesIncludeTax: true,
        extraCharge: { amountPaise: 2100, taxRateBps: 500 },
      });
      expect(inclusive.charge).toMatchObject({
        taxablePaise: 2000,
        cgstPaise: 50,
        totalPaise: 2100,
      });
      const noTax = calculateBill({
        ...base,
        serviceChargeBps: 0,
        chargeTax: false,
        extraCharge: { amountPaise: 2000, taxRateBps: 500 },
      });
      expect(noTax.charge).toMatchObject({ cgstPaise: 0, totalPaise: 2000 });
      expect(noTax.taxGroups).toEqual([]);
      expect(noTax.totalPaise).toBe(12000);
    });

    it('leaves the charge off a bill with nothing on it', () => {
      const empty = calculateBill({
        ...base,
        lines: [{ ...base.lines[0], void: true }],
        extraCharge: { amountPaise: 2000, taxRateBps: 500 },
      });
      expect(empty.charge.totalPaise).toBe(0);
      expect(empty.totalPaise).toBe(0);
    });
  });
});
