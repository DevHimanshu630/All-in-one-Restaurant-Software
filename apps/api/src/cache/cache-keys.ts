const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_PART = /^[A-Za-z0-9_.-]+$/;

function checkParts(parts: readonly string[]): void {
  if (parts.length === 0) throw new Error('A cache key needs a name.');
  for (const part of parts) {
    // ":" separates key levels, so a part containing it could reach into
    // another tenant's keys.
    if (!SAFE_PART.test(part)) {
      throw new Error(`Invalid cache key part: "${part}"`);
    }
  }
}

/**
 * Key naming rule. Tenant data: `tenant:{tenantId}:{name}[:{more}]`, for
 * example `tenant:3f0c…:menu`. Platform-wide data: `platform:{name}`.
 */
export function tenantKey(tenantId: string, ...parts: string[]): string {
  if (!UUID.test(tenantId)) throw new Error('Tenant id must be a UUID.');
  checkParts(parts);
  return ['tenant', tenantId.toLowerCase(), ...parts].join(':');
}

export function platformKey(...parts: string[]): string {
  checkParts(parts);
  return ['platform', ...parts].join(':');
}
