/**
 * Tables in the `public` schema that intentionally hold platform-wide data and
 * therefore have no tenant_id and no row-level security (for example a list of
 * subscription plans). Adding a table here is a security decision: review it.
 * The automated check in test/rls-guard.e2e-spec.ts fails for any other table
 * that is missing tenant isolation.
 */
export const PLATFORM_WIDE_TABLES: readonly string[] = [
  // The platform administrator area. The restaurant database account is
  // refused on all of these except `announcements`, which it may only read.
  'platform_users',
  'platform_sessions',
  'platform_auth_tokens',
  'platform_audit_logs',
  'platform_settings',
  'platform_templates',
  'announcements',
  'integration_events',
  'job_status',
  // Subscription plans and what they cost and include: the platform's own
  // catalogue. The restaurant account may read them, never write them.
  'subscription_plans',
  'plan_prices',
  'plan_entitlements',
  'subscription_invoice_sequences',
  'payment_webhook_events',
];
