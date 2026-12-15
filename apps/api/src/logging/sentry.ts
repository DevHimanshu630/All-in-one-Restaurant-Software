import * as Sentry from '@sentry/node';
import { setErrorReporter } from '../common/error-reporter.js';
import type { Env } from '../config/env.js';
import { redact, redactText } from './redact.js';

type SentryOptions = NonNullable<Parameters<typeof Sentry.init>[0]>;

/**
 * Connects the API to Sentry when SENTRY_DSN is set. Without it nothing is
 * sent anywhere and errors are only written to the log.
 *
 * Every unhandled error (the 500s) is sent with its request id, so the
 * Sentry issue, the log lines and the id a user quotes all match. The tenant
 * id is sent as a tag; no names, emails or request bodies are sent.
 */
export function setupSentry(
  env: Pick<Env, 'SENTRY_DSN' | 'NODE_ENV'>,
  overrides: Partial<SentryOptions> = {},
): boolean {
  if (!env.SENTRY_DSN) return false;

  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.NODE_ENV,
    // No trail of earlier console output or outgoing requests: those can hold
    // customer data or tokens.
    maxBreadcrumbs: 0,
    // Errors only. Performance tracing stays off.
    tracesSampleRate: 0,
    beforeSend(event) {
      // Same masking as the logs, as a safety net for secrets in error text.
      if (event.message) event.message = redactText(event.message);
      for (const exception of event.exception?.values ?? []) {
        if (exception.value) exception.value = redactText(exception.value);
        // Sentry attaches the source lines around each stack frame.
        for (const frame of exception.stacktrace?.frames ?? []) {
          if (frame.context_line) {
            frame.context_line = redactText(frame.context_line);
          }
          frame.pre_context = frame.pre_context?.map(redactText);
          frame.post_context = frame.post_context?.map(redactText);
          delete frame.vars;
        }
      }
      if (event.extra) event.extra = redact(event.extra) as typeof event.extra;
      // Headers and cookies can carry session tokens.
      delete event.request;
      return event;
    },
    ...overrides,
  });

  setErrorReporter({
    captureException(error, context) {
      Sentry.withScope((scope) => {
        if (context.requestId) scope.setTag('request_id', context.requestId);
        if (context.tenantId) scope.setTag('tenant_id', context.tenantId);
        if (context.userId) scope.setUser({ id: context.userId });
        if (context.method && context.path) {
          scope.setTag('route', `${context.method} ${context.path}`);
        }
        Sentry.captureException(error);
      });
    },
  });
  return true;
}

/** Sends anything still queued. Call before the process exits. */
export async function flushSentry(timeoutMs = 2000): Promise<void> {
  await Sentry.flush(timeoutMs);
}
