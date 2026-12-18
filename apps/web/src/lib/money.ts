/**
 * Money is always a whole number of paise (₹125.50 is 12550). These helpers
 * only turn it into text; nothing is calculated with decimal numbers.
 */

/** Groups digits the Indian way: 12345678 → "1,23,45,678". */
export function groupIndian(digits: string): string {
  if (digits.length <= 3) return digits;
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${rest},${last3}`;
}

/** "1,250.50" or "₹49.5" → paise. Undefined when it is not an amount with at most two decimals. */
export function parseRupees(text: string): number | undefined {
  const clean = text.trim().replace(/^₹/, "").replaceAll(",", "").trim();
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(clean)) return undefined;
  const [whole, fraction = ""] = clean.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

/** 12550 → "125.50", 12500 → "125": an amount as the text to edit. */
export function rupeesInput(paise: number): string {
  const fraction = paise % 100;
  return fraction === 0 ? String(paise / 100) : `${Math.floor(paise / 100)}.${String(fraction).padStart(2, "0")}`;
}

/** 1234567850 paise → "₹1,23,45,678.50". Whole rupees drop the paise when `trim` is set. */
export function formatInr(paise: number, options: { trim?: boolean } = {}): string {
  if (!Number.isSafeInteger(paise)) return "—";
  const abs = Math.abs(paise);
  const fraction = String(abs % 100).padStart(2, "0");
  const text = groupIndian(String(Math.floor(abs / 100))) + (options.trim && fraction === "00" ? "" : `.${fraction}`);
  return `${paise < 0 ? "-" : ""}₹${text}`;
}
