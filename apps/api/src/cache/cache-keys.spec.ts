import { platformKey, tenantKey } from './cache-keys.js';

const TENANT = '3f0c2a1e-9b7d-4c6a-8e5f-1a2b3c4d5e6f';

describe('cache keys', () => {
  it('builds tenant keys with the tenant id as prefix', () => {
    expect(tenantKey(TENANT, 'menu')).toBe(`tenant:${TENANT}:menu`);
    expect(tenantKey(TENANT, 'menu', 'outlet-1')).toBe(
      `tenant:${TENANT}:menu:outlet-1`,
    );
  });

  it('rejects a tenant id that is not a UUID', () => {
    expect(() => tenantKey('*', 'menu')).toThrow(/UUID/);
    expect(() => tenantKey('', 'menu')).toThrow(/UUID/);
  });

  it('rejects key parts that could reach into another tenant', () => {
    expect(() => tenantKey(TENANT, 'menu:other')).toThrow(/Invalid/);
    expect(() => tenantKey(TENANT, '*')).toThrow(/Invalid/);
    expect(() => tenantKey(TENANT)).toThrow(/name/);
  });

  it('builds platform keys', () => {
    expect(platformKey('plans')).toBe('platform:plans');
  });
});
