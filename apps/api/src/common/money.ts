/**
 * Money rule: every amount is a whole number of paise (1 rupee = 100 paise),
 * in the database, in the API and in calculations. ₹125.50 is 12550.
 * Decimal numbers such as 125.5 are never used for money, because binary
 * floating point cannot hold them exactly and totals drift by a paisa.
 */

const RUPEES = /^(\d{1,12})(?:\.(\d{1,2}))?$/;

/** Converts user input such as "125.5" or "125.50" to paise (12550). */
export function rupeesToPaise(input: string): number {
  const match = RUPEES.exec(input.trim());
  if (!match) {
    throw new Error(
      `"${input}" is not a valid rupee amount. Use digits with at most 2 decimals.`,
    );
  }
  const [, rupees, fraction = ''] = match;
  return Number(rupees) * 100 + Number(fraction.padEnd(2, '0'));
}

/** Formats paise for display: 1255000 → "₹12,550.00". */
export function formatInr(paise: number): string {
  if (!Number.isSafeInteger(paise)) {
    throw new Error('Amount in paise must be a whole number.');
  }
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100).toLocaleString('en-IN');
  return `${sign}₹${rupees}.${String(abs % 100).padStart(2, '0')}`;
}
