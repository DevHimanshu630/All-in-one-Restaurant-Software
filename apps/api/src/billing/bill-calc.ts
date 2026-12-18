/**
 * The arithmetic of a bill. Everything is whole paise and whole basis points
 * (hundredths of a percent); no decimal numbers are used, so totals never
 * drift by a paisa.
 *
 * Order of work, for every bill:
 *   1. line amount         = unit price × quantity
 *   2. item discount       comes off its own line
 *   3. bill discount       is spread over the lines in proportion to what is left
 *   4. service charge      is a percentage of what is left after both discounts,
 *                          spread over the lines the same way
 *   5. GST                 is worked out per line on (line + its service charge share)
 *   6. extra charge        a fixed packaging or delivery charge is added as it is,
 *                          never discounted, with GST at its own rate
 *   7. round off           the grand total to the nearest rupee, if the outlet does so
 *
 * Rounding rule: half a paisa rounds up. CGST and SGST are each rounded per
 * line from half the rate, so the two are always equal and their sum is the
 * line's GST exactly.
 */

export type DiscountType = 'percent' | 'amount';

/** `value` is basis points for `percent` (1000 = 10%), paise for `amount`. */
export interface Discount {
  type: DiscountType;
  value: number;
}

export interface CalcLine {
  id: string;
  /** What one unit costs, add-ons included, in paise. */
  unitPricePaise: number;
  quantity: number;
  /** GST rate in basis points: 5% is 500. */
  taxRateBps: number;
  discount?: Discount | null;
  /** A voided line stays on the bill for the record but counts for nothing. */
  void?: boolean;
}

export interface CalcInput {
  lines: CalcLine[];
  billDiscount?: Discount | null;
  /** 0 when the outlet has no service charge, or it was removed from this bill. */
  serviceChargeBps: number;
  /** True when menu prices already contain GST. */
  pricesIncludeTax: boolean;
  /** False for an outlet that is not a regular GST taxpayer: no GST is charged or shown. */
  chargeTax: boolean;
  roundToRupee: boolean;
  /**
   * A fixed charge for the whole bill: packaging for takeaway, delivery for
   * delivery. Not discounted, no service charge on it. Left out of an empty bill.
   */
  extraCharge?: { amountPaise: number; taxRateBps: number } | null;
}

/** What the extra charge adds to the bill. All zero when there is none. */
export interface ChargeAmounts {
  /** The charge as the outlet set it. */
  amountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  totalPaise: number;
}

export interface LineAmounts {
  id: string;
  grossPaise: number;
  itemDiscountPaise: number;
  billDiscountPaise: number;
  serviceChargePaise: number;
  /** The amount GST is charged on. */
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  /** What this line adds to the bill. */
  totalPaise: number;
}

export interface TaxGroup {
  rateBps: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
}

export interface BillAmounts {
  lines: LineAmounts[];
  /** Sum of unit price × quantity, before any discount. */
  grossPaise: number;
  itemDiscountPaise: number;
  billDiscountPaise: number;
  serviceChargePaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  /** One entry per GST rate on the bill, lowest rate first. */
  taxGroups: TaxGroup[];
  charge: ChargeAmounts;
  /** Positive or negative; added to reach a whole rupee. */
  roundOffPaise: number;
  totalPaise: number;
}

/** amount × bps / 10000, half a paisa up. */
export function percentOf(amountPaise: number, bps: number): number {
  return Math.floor((amountPaise * bps + 5000) / 10000);
}

/** What a discount takes off an amount: never negative, never more than the amount. */
export function discountAmount(
  amountPaise: number,
  discount: Discount | null | undefined,
): number {
  if (!discount || discount.value <= 0) return 0;
  const off =
    discount.type === 'percent'
      ? percentOf(amountPaise, discount.value)
      : discount.value;
  return Math.max(0, Math.min(off, amountPaise));
}

/**
 * Splits `total` over `weights` in proportion, in whole paise, so the parts
 * add up to `total` exactly. The paise left over after rounding down go to
 * the parts that lost the most, first come first on a tie.
 */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (total === 0 || sum === 0) return weights.map(() => 0);
  const exact = weights.map((w) => total * w);
  const parts = exact.map((e) => Math.floor(e / sum));
  let left = total - parts.reduce((a, b) => a + b, 0);
  const order = exact
    .map((e, index) => ({ index, remainder: e % sum }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const { index } of order) {
    if (left === 0) break;
    parts[index] += 1;
    left -= 1;
  }
  return parts;
}

export function calculateBill(input: CalcInput): BillAmounts {
  const active = input.lines.filter((line) => !line.void);

  const gross = active.map((line) => line.unitPricePaise * line.quantity);
  const itemDiscount = active.map((line, i) =>
    discountAmount(gross[i], line.discount),
  );
  const afterItem = gross.map((g, i) => g - itemDiscount[i]);
  const subtotal = afterItem.reduce((a, b) => a + b, 0);

  const billDiscountTotal = discountAmount(subtotal, input.billDiscount);
  const billDiscount = allocate(billDiscountTotal, afterItem);
  const net = afterItem.map((a, i) => a - billDiscount[i]);
  const netTotal = net.reduce((a, b) => a + b, 0);

  const serviceChargeTotal = percentOf(netTotal, input.serviceChargeBps);
  const serviceCharge = allocate(serviceChargeTotal, net);

  /** GST on an amount at a rate: each half, what it is charged on, and what it comes to. */
  const taxOn = (amount: number, rateBps: number) => {
    let half = 0;
    let taxable = amount;
    let total = amount;
    if (input.chargeTax && rateBps > 0) {
      if (input.pricesIncludeTax) {
        // The amount already contains GST: take each half out of it.
        half = Math.floor(
          (amount * rateBps + (10000 + rateBps)) / (2 * (10000 + rateBps)),
        );
        taxable = amount - 2 * half;
      } else {
        half = Math.floor((amount * rateBps + 10000) / 20000);
        total = amount + 2 * half;
      }
    }
    return { half, taxable, total };
  };

  const lines: LineAmounts[] = active.map((line, i) => {
    const { half, taxable, total } = taxOn(
      net[i] + serviceCharge[i],
      line.taxRateBps,
    );
    return {
      id: line.id,
      grossPaise: gross[i],
      itemDiscountPaise: itemDiscount[i],
      billDiscountPaise: billDiscount[i],
      serviceChargePaise: serviceCharge[i],
      taxablePaise: taxable,
      cgstPaise: half,
      sgstPaise: half,
      totalPaise: total,
    };
  });

  const sum = (pick: (line: LineAmounts) => number) =>
    lines.reduce((a, line) => a + pick(line), 0);

  const groups = new Map<number, TaxGroup>();
  if (input.chargeTax) {
    active.forEach((line, i) => {
      const group = groups.get(line.taxRateBps) ?? {
        rateBps: line.taxRateBps,
        taxablePaise: 0,
        cgstPaise: 0,
        sgstPaise: 0,
      };
      group.taxablePaise += lines[i].taxablePaise;
      group.cgstPaise += lines[i].cgstPaise;
      group.sgstPaise += lines[i].sgstPaise;
      groups.set(line.taxRateBps, group);
    });
  }

  const extra =
    input.extraCharge && input.extraCharge.amountPaise > 0 && active.length > 0
      ? input.extraCharge
      : null;
  const extraTax = extra ? taxOn(extra.amountPaise, extra.taxRateBps) : null;
  const charge: ChargeAmounts = {
    amountPaise: extra?.amountPaise ?? 0,
    taxablePaise: extraTax?.taxable ?? 0,
    cgstPaise: extraTax?.half ?? 0,
    sgstPaise: extraTax?.half ?? 0,
    totalPaise: extraTax?.total ?? 0,
  };
  if (extra && extraTax && input.chargeTax) {
    const group = groups.get(extra.taxRateBps) ?? {
      rateBps: extra.taxRateBps,
      taxablePaise: 0,
      cgstPaise: 0,
      sgstPaise: 0,
    };
    group.taxablePaise += extraTax.taxable;
    group.cgstPaise += extraTax.half;
    group.sgstPaise += extraTax.half;
    groups.set(extra.taxRateBps, group);
  }

  const beforeRounding = sum((l) => l.totalPaise) + charge.totalPaise;
  const rounded = input.roundToRupee
    ? Math.floor((beforeRounding + 50) / 100) * 100
    : beforeRounding;

  // Voided lines are reported with nothing against them, in their place.
  const byId = new Map(lines.map((l) => [l.id, l]));
  return {
    lines: input.lines.map(
      (line) =>
        byId.get(line.id) ?? {
          id: line.id,
          grossPaise: 0,
          itemDiscountPaise: 0,
          billDiscountPaise: 0,
          serviceChargePaise: 0,
          taxablePaise: 0,
          cgstPaise: 0,
          sgstPaise: 0,
          totalPaise: 0,
        },
    ),
    grossPaise: sum((l) => l.grossPaise),
    itemDiscountPaise: sum((l) => l.itemDiscountPaise),
    billDiscountPaise: billDiscountTotal,
    serviceChargePaise: serviceChargeTotal,
    taxablePaise: sum((l) => l.taxablePaise) + charge.taxablePaise,
    cgstPaise: sum((l) => l.cgstPaise) + charge.cgstPaise,
    sgstPaise: sum((l) => l.sgstPaise) + charge.sgstPaise,
    charge,
    taxGroups: [...groups.values()].sort((a, b) => a.rateBps - b.rateBps),
    roundOffPaise: rounded - beforeRounding,
    totalPaise: rounded,
  };
}

/** All discounts on a bill as basis points of its amount before discounts. */
export function discountShareBps(amounts: BillAmounts): number {
  if (amounts.grossPaise === 0) return 0;
  const off = amounts.itemDiscountPaise + amounts.billDiscountPaise;
  return Math.ceil((off * 10000) / amounts.grossPaise);
}
