import {
  add,
  costPerBase,
  displayCost,
  milli,
  negate,
  qty,
  scaled,
  toBase,
  unscaled,
  valuePaise,
} from './quantity.js';

describe('stock quantities', () => {
  it('reads decimals exactly', () => {
    expect(scaled('2.5', 3)).toBe(2500n);
    expect(scaled('-0.001', 3)).toBe(-1n);
    expect(scaled(0.1 + 0.2, 3)).toBe(300n);
    expect(scaled('1.0005', 3)).toBe(1001n);
    expect(scaled('.5', 3)).toBe(500n);
    expect(() => scaled('abc', 3)).toThrow();
    expect(() => scaled('', 3)).toThrow();
  });

  it('writes them back', () => {
    expect(unscaled(2500n, 3)).toBe('2.500');
    expect(unscaled(-1n, 3)).toBe('-0.001');
    expect(unscaled(0n, 6)).toBe('0.000000');
  });

  it('adds without floating point errors', () => {
    expect(add('0.100', '0.200')).toBe('0.300');
    expect(add('5.000', negate('7.250'))).toBe('-2.250');
    expect(milli('0.3')).toBe(300);
    expect(qty('2500.000')).toBe(2500);
  });

  it('turns an entered quantity into base units', () => {
    // 2.5 kg is 2500 g.
    expect(toBase(2.5, 1000)).toBe('2500.000');
    // 3 bags of 25 kg.
    expect(toBase(3, '25000.000')).toBe('75000.000');
    // Half a box of 12 pieces.
    expect(toBase(0.5, 12)).toBe('6.000');
    expect(toBase(0.333, 1)).toBe('0.333');
  });

  it('turns a price into a cost per base unit', () => {
    // 40 rupees a kilogram is 4 paise a gram.
    expect(costPerBase(4000, 1000)).toBe('4.000000');
    // 35 rupees a kilogram is 3.5 paise a gram.
    expect(costPerBase(3500, 1000)).toBe('3.500000');
    // 1,250 rupees for a 25 kg bag.
    expect(costPerBase(125000, 25000)).toBe('5.000000');
    expect(costPerBase(1000, 3)).toBe('333.333333');
  });

  it('values a quantity in whole paise', () => {
    expect(valuePaise('2500.000', '3.500000')).toBe(8750);
    expect(valuePaise('-2500.000', '3.500000')).toBe(-8750);
    expect(valuePaise('1.000', '0.333333')).toBe(0);
    // Large stock of an expensive item stays exact.
    expect(valuePaise('5000000.000', '250.000000')).toBe(1_250_000_000);
  });

  it('quotes a cost by the kilogram, litre or piece', () => {
    expect(displayCost('3.500000', 'g')).toBe(3500);
    expect(displayCost('0.012345', 'ml')).toBe(12.35);
    expect(displayCost('650.000000', 'pc')).toBe(650);
  });
});
