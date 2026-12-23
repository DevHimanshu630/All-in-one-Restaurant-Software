import type { BillingCycle } from '../database/types.js';

const DAY_MS = 86_400_000;

/**
 * The end of a billing period that starts at `start`: the same day and time
 * one month or one year later. A period that starts on the 31st ends on the
 * last day of a shorter month.
 */
export function periodEnd(start: Date, cycle: BillingCycle): Date {
  const months = cycle === 'yearly' ? 12 : 1;
  const end = new Date(start);
  const day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + months);
  const lastDay = new Date(
    Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0),
  ).getUTCDate();
  end.setUTCDate(Math.min(day, lastDay));
  return end;
}

export interface Tax {
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
}

/**
 * GST on a subscription charge.
 *
 * Inside the seller's own state the tax is split into two equal halves, CGST
 * and SGST; to another state it is one IGST. Each half is rounded on its own,
 * so the two halves are always equal and the parts always add up to the
 * total, with no paisa left over.
 *
 * `pricesIncludeGst` says whether `amountPaise` already has the tax inside it.
 */
export function gstFor(
  amountPaise: number,
  rateBps: number,
  sameState: boolean,
  pricesIncludeGst = false,
): Tax {
  if (!Number.isSafeInteger(amountPaise) || amountPaise < 0)
    throw new RangeError('The amount must be a whole number of paise.');
  const taxablePaise = pricesIncludeGst
    ? Math.round((amountPaise * 10_000) / (10_000 + rateBps))
    : amountPaise;
  if (sameState) {
    const half = Math.round((taxablePaise * rateBps) / 2 / 10_000);
    return {
      taxablePaise,
      cgstPaise: half,
      sgstPaise: half,
      igstPaise: 0,
      totalPaise: taxablePaise + 2 * half,
    };
  }
  const igstPaise = Math.round((taxablePaise * rateBps) / 10_000);
  return {
    taxablePaise,
    cgstPaise: 0,
    sgstPaise: 0,
    igstPaise,
    totalPaise: taxablePaise + igstPaise,
  };
}

/**
 * What an upgrade costs in the middle of a paid period: the difference
 * between the two prices, for the share of the period that is left.
 * Never negative: moving to a cheaper plan is a downgrade, not an upgrade.
 */
export function upgradeCharge(
  oldPricePaise: number,
  newPricePaise: number,
  period: { start: Date; end: Date },
  now: Date,
): number {
  const whole = period.end.getTime() - period.start.getTime();
  const left = Math.min(
    whole,
    Math.max(0, period.end.getTime() - now.getTime()),
  );
  if (whole <= 0 || newPricePaise <= oldPricePaise) return 0;
  return Math.round(((newPricePaise - oldPricePaise) * left) / whole);
}

/** Whole days from now until `when`, counting a part of a day as a day. Never negative. */
export function daysUntil(when: Date, now: Date): number {
  return Math.max(0, Math.ceil((when.getTime() - now.getTime()) / DAY_MS));
}

/** `RMS/2627/000123`: the platform's invoice number. At most 16 characters, as GST requires. */
export function platformInvoiceNumber(fy: string, seq: number): string {
  if (!Number.isInteger(seq) || seq < 1 || seq > 999_999)
    throw new RangeError('No invoice numbers left for this year.');
  return `RMS/${fy}/${String(seq).padStart(6, '0')}`;
}
