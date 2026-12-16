import {
  fssaiSchema,
  gstinCheckCharacter,
  gstinProblem,
  gstinSchema,
  INDIAN_STATES,
  phoneSchema,
  pinCodeSchema,
  stateName,
} from './india.js';

describe('Indian states', () => {
  it('lists 36 states and union territories with unique two-digit codes', () => {
    expect(INDIAN_STATES).toHaveLength(36);
    expect(new Set(INDIAN_STATES.map((s) => s.code)).size).toBe(36);
    for (const s of INDIAN_STATES) expect(s.code).toMatch(/^\d{2}$/);
  });

  it('finds a state by its GST code', () => {
    expect(stateName('27')).toBe('Maharashtra');
    expect(stateName('07')).toBe('Delhi');
    expect(stateName('99')).toBeUndefined();
  });
});

describe('GSTIN', () => {
  it('accepts a well-known valid number', () => {
    expect(gstinProblem('27AAPFU0939F1ZV')).toBeUndefined();
    expect(gstinSchema.parse(' 27aapfu0939f1zv ')).toBe('27AAPFU0939F1ZV');
  });

  it('calculates the check character', () => {
    expect(gstinCheckCharacter('27AAPFU0939F1Z')).toBe('V');
  });

  it('rejects a single wrong character', () => {
    expect(gstinProblem('27AAPFU0939F1ZX')).toMatch(/not valid/);
    expect(gstinProblem('27AAPFU0938F1ZV')).toMatch(/not valid/);
  });

  it('rejects the wrong shape', () => {
    for (const bad of [
      '',
      '27AAPFU0939F1Z',
      '27AAPFU0939F1ZVV',
      'AAAPFU0939F1ZV1',
      '27aapfu0939f1zv',
    ]) {
      expect(gstinProblem(bad)).toMatch(/15 characters/);
    }
  });
});

describe('other Indian formats', () => {
  it('checks PIN codes', () => {
    expect(pinCodeSchema.parse('400001')).toBe('400001');
    for (const bad of ['40000', '4000011', '012345', 'abcdef']) {
      expect(pinCodeSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('checks FSSAI licence numbers', () => {
    expect(fssaiSchema.parse('10012345000123')).toBe('10012345000123');
    expect(fssaiSchema.safeParse('1001234500012').success).toBe(false);
    expect(fssaiSchema.safeParse('1001234500012A').success).toBe(false);
  });

  it('stores mobiles and landlines in one form', () => {
    expect(phoneSchema.parse('98765 43210')).toBe('+919876543210');
    expect(phoneSchema.parse('+91 98765-43210')).toBe('+919876543210');
    expect(phoneSchema.parse('022 2345 6789')).toBe('+912223456789');
    expect(phoneSchema.parse('(011) 23456789')).toBe('+911123456789');
    for (const bad of ['12345', '98765432101', 'phone']) {
      expect(phoneSchema.safeParse(bad).success).toBe(false);
    }
  });
});
