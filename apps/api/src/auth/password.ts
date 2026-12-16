import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

// scrypt with OWASP-recommended cost (N=2^15, r=8, p=3). The parameters are
// stored with each hash, so they can be raised later without breaking old ones.
const N = 2 ** 15;
const R = 8;
const P = 3;
const KEY_LENGTH = 32;
const MAX_MEMORY = 128 * 1024 * 1024;

function derive(
  password: string,
  salt: Buffer,
  n: number,
  r: number,
  p: number,
  length: number,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password.normalize('NFKC'),
      salt,
      length,
      { N: n, r, p, maxmem: MAX_MEMORY },
      (error, key) => (error ? reject(error) : resolve(key)),
    );
  });
}

/** Returns a one-way hash. The password itself is never stored. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, N, R, P, KEY_LENGTH);
  return [
    'scrypt',
    N,
    R,
    P,
    salt.toString('base64'),
    key.toString('base64'),
  ].join('$');
}

export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const [scheme, n, r, p, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = await derive(
    password,
    Buffer.from(salt, 'base64'),
    Number(n),
    Number(r),
    Number(p),
    expected.length,
  );
  return timingSafeEqual(actual, expected);
}

/** A real hash of a random value, used to spend the same time when no user is found. */
export const DUMMY_HASH = await hashPassword(randomBytes(16).toString('hex'));

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

// The passwords attackers try first. Kept short on purpose: length is the
// main defence, this only stops the most obvious choices.
const COMMON = new Set([
  '12345678',
  '123456789',
  '1234567890',
  '11111111',
  '00000000',
  '87654321',
  'password',
  'password1',
  'password123',
  'passw0rd',
  'qwertyui',
  'qwerty123',
  'qwertyuiop',
  'asdfghjkl',
  'zxcvbnm123',
  'abcdefgh',
  'abcd1234',
  'abc12345',
  'iloveyou',
  'welcome1',
  'welcome123',
  'admin123',
  'admin1234',
  'administrator',
  'letmein123',
  'india123',
  'india@123',
  'bharat123',
  'krishna123',
  'jaimatadi',
  'sairam123',
  'restaurant',
  'restaurant1',
  'restaurant123',
  'cashier123',
  'manager123',
  'owner123',
  'changeme',
  'change_me',
  'test1234',
  'testtest',
  'p@ssw0rd',
  'p@ssword',
  'pass@123',
  'pass1234',
  'user1234',
  'login123',
  '1q2w3e4r',
  '1qaz2wsx',
  'q1w2e3r4',
  'a1b2c3d4',
  'monkey123',
  'dragon123',
  'football',
  'cricket123',
  'sachin123',
  'mumbai123',
  'delhi123',
]);

/**
 * Returns why a password is not acceptable, or undefined when it is fine.
 * Rules: 8 to 128 characters, not a common password, not one repeated
 * character, and not the person's own email or mobile number.
 */
export function passwordProblem(
  password: string,
  personal: (string | null | undefined)[] = [],
): string | undefined {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `Use at least ${PASSWORD_MIN_LENGTH} characters.`;
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return `Use at most ${PASSWORD_MAX_LENGTH} characters.`;
  }
  const lower = password.toLowerCase();
  if (COMMON.has(lower) || /^(.)\1+$/.test(password)) {
    return 'This password is too common. Choose one that is harder to guess.';
  }
  for (const value of personal) {
    if (!value) continue;
    const text = value.toLowerCase();
    const local = text.split('@')[0];
    if (lower === text || (local.length >= 4 && lower === local)) {
      return 'Do not use your email or mobile number as the password.';
    }
  }
  return undefined;
}
