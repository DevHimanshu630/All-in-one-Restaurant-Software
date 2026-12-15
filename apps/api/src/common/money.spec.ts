import { formatInr, rupeesToPaise } from './money.js';

describe('money', () => {
  it('converts rupees to whole paise without rounding errors', () => {
    expect(rupeesToPaise('125.50')).toBe(12550);
    expect(rupeesToPaise('125.5')).toBe(12550);
    expect(rupeesToPaise('0.07')).toBe(7);
    expect(rupeesToPaise('19.99')).toBe(1999); // 19.99 * 100 is 1998.9999… in floating point
    expect(rupeesToPaise(' 1000 ')).toBe(100000);
  });

  it('rejects amounts that are not valid rupees', () => {
    for (const bad of ['', 'abc', '-5', '1.234', '1,000', '1e3']) {
      expect(() => rupeesToPaise(bad)).toThrow(/not a valid rupee amount/);
    }
  });

  it('formats paise with Indian digit grouping', () => {
    expect(formatInr(12550)).toBe('₹125.50');
    expect(formatInr(1255000000)).toBe('₹1,25,50,000.00');
    expect(formatInr(5)).toBe('₹0.05');
    expect(formatInr(-12550)).toBe('-₹125.50');
  });

  it('refuses fractional paise', () => {
    expect(() => formatInr(10.5)).toThrow(/whole number/);
  });
});
