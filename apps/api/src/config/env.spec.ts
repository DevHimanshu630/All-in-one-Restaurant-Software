import { InvalidEnvError, parseEnv } from './env.js';

const valid = {
  DATABASE_URL: 'postgresql://rms:secret@localhost:5432/rms_dev',
  DATABASE_PLATFORM_URL:
    'postgresql://rms_platform:secret@localhost:5432/rms_dev',
  REDIS_URL: 'redis://localhost:6379',
};

describe('parseEnv', () => {
  it('applies defaults for optional variables', () => {
    const env = parseEnv(valid);
    expect(env.PORT).toBe(4000);
    expect(env.NODE_ENV).toBe('development');
  });

  it('reads CORS_ORIGINS as a list', () => {
    expect(parseEnv(valid).CORS_ORIGINS).toEqual(['http://localhost:3000']);
    expect(
      parseEnv({
        ...valid,
        CORS_ORIGINS: 'https://a.example/, https://b.example',
      }).CORS_ORIGINS,
    ).toEqual(['https://a.example', 'https://b.example']);
  });

  it('converts PORT to a number', () => {
    expect(parseEnv({ ...valid, PORT: '5000' }).PORT).toBe(5000);
  });

  it('names every missing required variable', () => {
    expect(() => parseEnv({})).toThrow(InvalidEnvError);
    expect(() => parseEnv({})).toThrow(/DATABASE_URL/);
    expect(() => parseEnv({})).toThrow(/REDIS_URL/);
  });

  it('rejects a database URL with the wrong protocol', () => {
    expect(() =>
      parseEnv({ ...valid, DATABASE_URL: 'mysql://localhost/rms' }),
    ).toThrow(/DATABASE_URL/);
  });
});
