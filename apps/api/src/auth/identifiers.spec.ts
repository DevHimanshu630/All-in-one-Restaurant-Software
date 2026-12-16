import { normalizeMobile, parseIdentifier } from './identifiers.js';

describe('mobile numbers', () => {
  it('stores every way of typing a number in one form', () => {
    for (const input of [
      '9876543210',
      '+919876543210',
      '919876543210',
      '09876543210',
      '98765 43210',
      '+91 98765-43210',
    ]) {
      expect(normalizeMobile(input)).toBe('+919876543210');
    }
  });

  it('rejects numbers that are not Indian mobiles', () => {
    for (const input of [
      '12345',
      '1234567890',
      '98765432101',
      'abcdefghij',
      '',
    ]) {
      expect(normalizeMobile(input)).toBeUndefined();
    }
  });
});

describe('sign-in identifier', () => {
  it('recognises an email and lower-cases it', () => {
    expect(parseIdentifier('  Asha@Spice.Example ')).toEqual({
      email: 'asha@spice.example',
    });
  });
  it('recognises a mobile number', () => {
    expect(parseIdentifier('98765 43210')).toEqual({ mobile: '+919876543210' });
  });
  it('returns nothing for anything else', () => {
    expect(parseIdentifier('not-an-account')).toBeUndefined();
    expect(parseIdentifier('bad@')).toBeUndefined();
  });
});
