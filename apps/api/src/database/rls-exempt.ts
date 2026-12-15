/**
 * Tables in the `public` schema that intentionally hold platform-wide data and
 * therefore have no tenant_id and no row-level security (for example a list of
 * subscription plans). Adding a table here is a security decision: review it.
 * The automated check in test/rls-guard.e2e-spec.ts fails for any other table
 * that is missing tenant isolation.
 */
export const PLATFORM_WIDE_TABLES: readonly string[] = [];
