import type * as Sentry from "@sentry/nextjs";

type Options = NonNullable<Parameters<typeof Sentry.init>[0]>;

/**
 * Settings shared by the browser and the server side of the web app.
 * Error tracking is off until NEXT_PUBLIC_SENTRY_DSN is set. A DSN only
 * allows sending errors, so it is safe to expose in the browser.
 */
export const sentryOptions: Options = {
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN || undefined,
  enabled: Boolean(process.env.NEXT_PUBLIC_SENTRY_DSN),
  environment: process.env.NEXT_PUBLIC_APP_ENV || process.env.NODE_ENV,
  // Errors only. Performance tracing stays off.
  tracesSampleRate: 0,
};
