import { z } from 'zod';

const postgresUrl = z.url({ protocol: /^postgres(ql)?$/ });

const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'staging', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z
    .enum(['debug', 'info', 'warn', 'error', 'fatal'])
    .default('info'),
  // json: one JSON object per line, for servers. pretty: easier to read locally.
  LOG_FORMAT: z.enum(['json', 'pretty']).default('json'),
  // Email. Any provider that offers SMTP works. Empty means nothing is sent.
  SMTP_URL: z
    .union([z.literal(''), z.url({ protocol: /^smtps?$/ })])
    .optional()
    .transform((value) => value || undefined),
  MAIL_FROM: z.string().min(3).default('RMS <no-reply@rms.local>'),
  // Address of the web app, for the links inside emails.
  WEB_URL: z
    .url({ protocol: /^https?$/ })
    .default('http://localhost:3000')
    .transform((url) => url.replace(/\/+$/, '')),
  // Error tracking. Leave empty to keep it off (errors are still logged).
  SENTRY_DSN: z
    .union([z.literal(''), z.url({ protocol: /^https?$/ })])
    .optional()
    .transform((value) => value || undefined),
  // App role: row-level security applies. Used for all tenant requests.
  DATABASE_URL: postgresUrl,
  // Platform role: bypasses row-level security. Platform code paths only.
  DATABASE_PLATFORM_URL: postgresUrl,
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  // Web addresses allowed to call the API from a browser, separated by commas.
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:3000')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim().replace(/\/+$/, ''))
        .filter(Boolean),
    ),
});

export type Env = z.infer<typeof envSchema>;

/** Injection token for the validated environment. */
export const ENV = Symbol('ENV');

export class InvalidEnvError extends Error {}

/**
 * Validates the environment. Throws one readable error that lists every
 * missing or invalid variable, so the app refuses to start half-configured.
 */
export function parseEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const lines = result.error.issues.map(
      (issue) => `  - ${issue.path.join('.')}: ${issue.message}`,
    );
    throw new InvalidEnvError(
      `Invalid environment configuration:\n${lines.join('\n')}\n` +
        'Copy .env.example to .env in the repository root and fill in the values.',
    );
  }
  return result.data;
}
