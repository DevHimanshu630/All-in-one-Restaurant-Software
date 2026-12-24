import { randomBytes } from 'node:crypto';
import { MAX_ATTEMPTS, RETRY_DELAYS_MS } from './messages.service.js';
import { providerOf, PROVIDERS } from './providers.js';
import { hint, SecretBox } from './secret-box.js';

describe('stored secrets', () => {
  const box = new SecretBox(randomBytes(32));

  it('come back as they went in, and never look the same twice', () => {
    const secret = 'rzp_live_ABCdef123456';
    const a = box.seal(secret);
    const b = box.seal(secret);
    expect(a).not.toBe(b);
    expect(a).not.toContain(secret);
    expect(a.startsWith('v1:')).toBe(true);
    expect(box.open(a)).toBe(secret);
    expect(box.open(b)).toBe(secret);
  });

  it('cannot be read with another key, or after being changed', () => {
    const sealed = box.seal('secret value');
    expect(() => new SecretBox(randomBytes(32)).open(sealed)).toThrow();
    const parts = sealed.split(':');
    const tampered = [
      parts[0],
      parts[1],
      parts[2],
      Buffer.from('other value!').toString('base64'),
    ].join(':');
    expect(() => box.open(tampered)).toThrow();
    expect(() => box.open('not a stored secret')).toThrow();
  });

  it('need a key of the right size', () => {
    expect(() => new SecretBox(randomBytes(16))).toThrow();
  });

  it('are shown again only by their last four characters', () => {
    expect(hint('rzp_live_ABCdef123456')).toBe('••••3456');
    // Too short to show any of it.
    expect(hint('abc123')).toBe('••••');
  });
});

describe('outside services', () => {
  it('each say which fields are secret', () => {
    expect(
      providerOf('payment_gateway')!
        .fields.filter((f) => f.secret)
        .map((f) => f.key),
    ).toEqual(['keySecret', 'webhookSecret']);
    expect(providerOf('nothing')).toBeUndefined();
  });

  it('that are waiting for access cannot be connected', () => {
    expect(PROVIDERS.filter((p) => !p.available).map((p) => p.key)).toEqual([
      'swiggy',
      'zomato',
    ]);
  });
});

describe('trying again', () => {
  it('waits longer each time and stops after six tries', () => {
    expect(MAX_ATTEMPTS).toBe(6);
    expect([...RETRY_DELAYS_MS]).toEqual(
      [...RETRY_DELAYS_MS].sort((a, b) => a - b),
    );
    // About seven and a half hours in all.
    expect(RETRY_DELAYS_MS.reduce((a, b) => a + b, 0)).toBe(26_460_000);
  });
});
