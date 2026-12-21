import type { BaseUnit } from '../database/types.js';

/**
 * Quantities and costs of stock, without floating point.
 *
 * A quantity is a decimal with three places in the item's base unit (gram,
 * millilitre or piece). A cost is paise per base unit with six places. Both
 * travel as text and are worked on as whole numbers of thousandths or
 * millionths, so 0.1 + 0.2 is exactly 0.3.
 */

export const QUANTITY_PLACES = 3;
export const COST_PLACES = 6;

export interface StandardUnit {
  code: string;
  /** How it is written beside a number. */
  label: string;
  name: string;
  group: 'weight' | 'volume' | 'count';
  base: BaseUnit;
  /** Base units in one of this unit. */
  factor: number;
}

export const STANDARD_UNITS: readonly StandardUnit[] = [
  {
    code: 'g',
    label: 'g',
    name: 'Gram',
    group: 'weight',
    base: 'g',
    factor: 1,
  },
  {
    code: 'kg',
    label: 'kg',
    name: 'Kilogram',
    group: 'weight',
    base: 'g',
    factor: 1000,
  },
  {
    code: 'ml',
    label: 'ml',
    name: 'Millilitre',
    group: 'volume',
    base: 'ml',
    factor: 1,
  },
  // A capital L: a small one is read as the digit 1.
  {
    code: 'l',
    label: 'L',
    name: 'Litre',
    group: 'volume',
    base: 'ml',
    factor: 1000,
  },
  {
    code: 'pc',
    label: 'pc',
    name: 'Piece',
    group: 'count',
    base: 'pc',
    factor: 1,
  },
];

/** The unit a cost is quoted in: nobody prices rice by the gram. */
export const COST_UNIT: Record<BaseUnit, { code: string; factor: number }> = {
  g: { code: 'kg', factor: 1000 },
  ml: { code: 'l', factor: 1000 },
  pc: { code: 'pc', factor: 1 },
};

export const standardUnit = (code: string): StandardUnit | undefined =>
  STANDARD_UNITS.find((unit) => unit.code === code.toLowerCase());

/** A decimal as a whole number of 10^-places. Rounds half away from zero. */
export function scaled(value: string | number, places: number): bigint {
  const text = typeof value === 'number' ? plain(value) : value.trim();
  const match = /^(-?)(\d*)(?:\.(\d*))?$/.exec(text);
  if (!match || (match[2] === '' && (match[3] ?? '') === '')) {
    throw new Error(`Not a decimal number: ${String(value)}`);
  }
  const [, sign, whole, fraction = ''] = match;
  const kept = fraction.slice(0, places).padEnd(places, '0');
  let result = BigInt((whole || '0') + kept);
  if (fraction.length > places && fraction[places] >= '5') result += 1n;
  return sign === '-' ? -result : result;
}

/** A JavaScript number as plain decimal text (never `1e-7`). */
function plain(value: number): string {
  if (!Number.isFinite(value)) throw new Error('Not a finite number.');
  return value.toFixed(9).replace(/\.?0+$/, '');
}

/** The decimal text of a whole number of 10^-places. */
export function unscaled(value: bigint, places: number): string {
  const negative = value < 0n;
  const digits = (negative ? -value : value)
    .toString()
    .padStart(places + 1, '0');
  const text = `${digits.slice(0, -places)}.${digits.slice(-places)}`;
  return (negative ? '-' : '') + text;
}

/** Divides, rounding half away from zero. */
function divide(a: bigint, b: bigint): bigint {
  const negative = a < 0n !== b < 0n;
  const x = a < 0n ? -a : a;
  const y = b < 0n ? -b : b;
  const result = (x * 2n + y) / (y * 2n);
  return negative ? -result : result;
}

const Q = 10n ** BigInt(QUANTITY_PLACES);
const C = 10n ** BigInt(COST_PLACES);

/** Thousandths of a base unit, as a number that is safe to compare and add. */
export const milli = (quantity: string | number): number =>
  Number(scaled(quantity, QUANTITY_PLACES));

export const fromMilli = (value: number): string =>
  unscaled(BigInt(Math.round(value)), QUANTITY_PLACES);

/** A quantity read from the database, for a response. */
export const qty = (value: string | number): number => milli(value) / 1000;
export const qtyOrNull = (value: string | number | null): number | null =>
  value === null ? null : qty(value);

export const negate = (quantity: string): string =>
  unscaled(-scaled(quantity, QUANTITY_PLACES), QUANTITY_PLACES);

export const add = (a: string, b: string): string =>
  unscaled(
    scaled(a, QUANTITY_PLACES) + scaled(b, QUANTITY_PLACES),
    QUANTITY_PLACES,
  );

/** An entered quantity in its unit, as a quantity in the base unit. */
export function toBase(entered: string | number, factor: string | number) {
  const result = divide(
    scaled(entered, QUANTITY_PLACES) * scaled(factor, QUANTITY_PLACES),
    Q,
  );
  return unscaled(result, QUANTITY_PLACES);
}

/** The price of one entered unit, as the cost of one base unit. */
export function costPerBase(pricePaise: number, factor: string | number) {
  const result = divide(
    BigInt(Math.round(pricePaise)) * C * Q,
    scaled(factor, QUANTITY_PLACES),
  );
  return unscaled(result, COST_PLACES);
}

/** What a quantity is worth, in whole paise. */
export function valuePaise(quantity: string, unitCost: string): number {
  return Number(
    divide(
      scaled(quantity, QUANTITY_PLACES) * scaled(unitCost, COST_PLACES),
      Q * C,
    ),
  );
}

/** A cost per base unit as paise per kilogram, litre or piece, to two places. */
export function displayCost(unitCost: string, base: BaseUnit): number {
  const hundredths = divide(
    scaled(unitCost, COST_PLACES) * BigInt(COST_UNIT[base].factor) * 100n,
    C,
  );
  return Number(hundredths) / 100;
}
