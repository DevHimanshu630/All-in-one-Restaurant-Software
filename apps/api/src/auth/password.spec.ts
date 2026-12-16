import { hashPassword, passwordProblem, verifyPassword } from './password.js';

describe('password hashing', () => {
  it('verifies the right password and rejects a wrong one', async () => {
    const hash = await hashPassword('correct horse battery');
    expect(hash).not.toContain('correct horse');
    expect(await verifyPassword('correct horse battery', hash)).toBe(true);
    expect(await verifyPassword('correct horse batterx', hash)).toBe(false);
  });

  it('gives a different hash each time for the same password', async () => {
    expect(await hashPassword('same password')).not.toBe(
      await hashPassword('same password'),
    );
  });

  it('rejects a stored value it does not understand', async () => {
    expect(await verifyPassword('x', 'plain-text')).toBe(false);
  });
});

describe('password rules', () => {
  it('accepts a long ordinary password without symbols or capitals', () => {
    expect(passwordProblem('blue kettle forty')).toBeUndefined();
    expect(passwordProblem('mysecret88')).toBeUndefined();
  });

  it('rejects short passwords', () => {
    expect(passwordProblem('abc123')).toMatch(/at least 8/);
  });

  it('rejects common passwords and repeated characters', () => {
    expect(passwordProblem('12345678')).toMatch(/too common/);
    expect(passwordProblem('Password123')).toMatch(/too common/);
    expect(passwordProblem('aaaaaaaaaa')).toMatch(/too common/);
  });

  it("rejects the person's own email or mobile number", () => {
    expect(
      passwordProblem('asha@spice.example', ['asha@spice.example']),
    ).toMatch(/email or mobile/);
    expect(passwordProblem('ashaverma', ['ashaverma@spice.example'])).toMatch(
      /email or mobile/,
    );
    expect(passwordProblem('+919876543210', [null, '+919876543210'])).toMatch(
      /email or mobile/,
    );
  });
});
