/** GST allows at most 16 characters in an invoice number. */
export const INVOICE_NUMBER_MAX = 16;
/** The longest bill number prefix an outlet may choose. */
export const BILL_PREFIX_MAX = 5;

/**
 * The financial year a date belongs to, as on Indian invoices: April to
 * March. `2026-12-18` and `2027-03-31` are both `2627`.
 */
export function financialYear(date: string): string {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const start = month >= 4 ? year : year - 1;
  const two = (y: number) => String(y % 100).padStart(2, '0');
  return `${two(start)}${two(start + 1)}`;
}

/** The prefix as it is printed: letters and digits only, at most five. */
export function cleanPrefix(prefix: string): string {
  const clean = prefix
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, BILL_PREFIX_MAX);
  return clean === '' ? 'INV' : clean;
}

/**
 * `BAN-2627-000123`: prefix, financial year, running number. The running
 * number restarts at 1 each financial year and is as wide as the 16
 * characters allow, up to six digits.
 */
export function invoiceNumber(prefix: string, fy: string, seq: number): string {
  const clean = cleanPrefix(prefix);
  const room = INVOICE_NUMBER_MAX - clean.length - fy.length - 2;
  const digits = String(seq).padStart(Math.min(6, room), '0');
  if (!Number.isInteger(seq) || seq < 1 || digits.length > room) {
    throw new RangeError('No invoice numbers left for this prefix and year.');
  }
  return `${clean}-${fy}-${digits}`;
}
