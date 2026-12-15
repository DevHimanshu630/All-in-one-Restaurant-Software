import { REDACTED, redact, redactText } from './redact.js';

describe('redact', () => {
  it('replaces values under sensitive keys, at any depth', () => {
    expect(
      redact({
        email: 'owner@example.com',
        password: 'hunter2',
        nested: { accessToken: 'abc', otp: '123456', apiKey: 'k', pin: '4321' },
        headers: { authorization: 'Bearer abc.def.ghi', cookie: 'sid=1' },
      }),
    ).toEqual({
      email: 'owner@example.com',
      password: REDACTED,
      nested: {
        accessToken: REDACTED,
        otp: REDACTED,
        apiKey: REDACTED,
        pin: REDACTED,
      },
      headers: { authorization: REDACTED, cookie: REDACTED },
    });
  });

  it('keeps ordinary fields that only look similar', () => {
    expect(redact({ shipping: 'x', opinion: 'y', tableCount: 4 })).toEqual({
      shipping: 'x',
      opinion: 'y',
      tableCount: 4,
    });
  });

  it('masks the password inside a connection string', () => {
    expect(
      redactText(
        'connect postgresql://rms_app:s3cret@localhost:5432/rms failed',
      ),
    ).toBe(
      `connect postgresql://rms_app:${REDACTED}@localhost:5432/rms failed`,
    );
  });

  it('masks bearer tokens and JSON Web Tokens', () => {
    expect(redactText('Authorization: Bearer abcdef123456')).not.toContain(
      'abcdef123456',
    );
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl';
    expect(redactText(`token was ${jwt}`)).not.toContain(jwt);
  });

  it('masks key=value pairs inside text', () => {
    expect(redactText('login failed password=hunter2 for user 5')).toBe(
      `login failed password=${REDACTED} for user 5`,
    );
    expect(redactText('{"otp": "123456", "name": "A"}')).toBe(
      `{"otp": ${REDACTED}, "name": "A"}`,
    );
  });

  it('handles errors, arrays and deep nesting without throwing', () => {
    const error = new Error('bad token=abc123');
    expect((redact(error) as { message: string }).message).toBe(
      `bad token=${REDACTED}`,
    );
    expect(redact([{ secret: 'x' }])).toEqual([{ secret: REDACTED }]);
    const deep: Record<string, unknown> = {};
    let cursor = deep;
    for (let i = 0; i < 20; i++) {
      cursor.child = {};
      cursor = cursor.child as Record<string, unknown>;
    }
    expect(() => redact(deep)).not.toThrow();
  });
});
