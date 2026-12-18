import { describe, expect, it } from 'vitest';
import { cleanPrefix, financialYear, invoiceNumber } from './invoice-number.js';

describe('financialYear', () => {
  it('runs from April to March', () => {
    expect(financialYear('2026-12-18')).toBe('2627');
    expect(financialYear('2027-03-31')).toBe('2627');
    expect(financialYear('2027-04-01')).toBe('2728');
    expect(financialYear('2026-01-05')).toBe('2526');
    expect(financialYear('2099-06-01')).toBe('9900');
  });
});

describe('invoiceNumber', () => {
  it('joins prefix, financial year and a six-digit running number', () => {
    expect(invoiceNumber('BAN', '2627', 123)).toBe('BAN-2627-000123');
    expect(invoiceNumber('MAIN', '2627', 1)).toBe('MAIN-2627-000001');
    expect(invoiceNumber('A', '2627', 999999)).toBe('A-2627-999999');
  });

  it('never goes over 16 characters', () => {
    const five = invoiceNumber('SOUTH', '2627', 42);
    expect(five).toBe('SOUTH-2627-00042');
    expect(five).toHaveLength(16);
    expect(invoiceNumber('MAIN', '2627', 999999)).toHaveLength(16);
  });

  it('prints only letters and digits of the prefix, at most five', () => {
    expect(cleanPrefix('sg-25')).toBe('SG25');
    expect(cleanPrefix('BANDRAWEST')).toBe('BANDR');
    expect(cleanPrefix('--')).toBe('INV');
    expect(invoiceNumber('and/25', '2627', 7)).toBe('AND25-2627-00007');
  });

  it('refuses a number that does not fit rather than break the limit', () => {
    expect(() => invoiceNumber('SOUTH', '2627', 100000)).toThrow(RangeError);
    expect(() => invoiceNumber('BAN', '2627', 0)).toThrow(RangeError);
    expect(() => invoiceNumber('BAN', '2627', 1.5)).toThrow(RangeError);
  });
});
