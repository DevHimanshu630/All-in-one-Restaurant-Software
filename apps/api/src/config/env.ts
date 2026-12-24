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
  // Uploaded files (menu photos). "local" keeps them in a folder on this
  // machine; "s3" in Amazon S3 or any S3-compatible store.
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  STORAGE_LOCAL_DIR: z.string().min(1).default('storage'),
  // The public address of the files (a bucket or CDN). Empty: the API serves them.
  STORAGE_PUBLIC_URL: z
    .union([z.literal(''), z.url({ protocol: /^https?$/ })])
    .optional()
    .transform((value) => value?.replace(/\/+$/, '') || undefined),
  STORAGE_S3_BUCKET: z
    .string()
    .optional()
    .transform((v) => v || undefined),
  STORAGE_S3_REGION: z
    .string()
    .optional()
    .transform((v) => v || undefined),
  STORAGE_S3_ENDPOINT: z
    .union([z.literal(''), z.url({ protocol: /^https?$/ })])
    .optional()
    .transform((value) => value || undefined),
  STORAGE_S3_FORCE_PATH_STYLE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  // The key that encrypts the keys restaurants store for outside services
  // (payment gateway, SMS and so on). 32 random bytes as base64:
  //   openssl rand -base64 32
  // Keep it in the secret manager, never in the database. Without it those
  // stored keys cannot be read. Required in production.
  CREDENTIALS_KEY: z
    .string()
    .optional()
    .transform((v) => v || undefined)
    .refine((v) => v === undefined || Buffer.from(v, 'base64').length === 32, {
      error:
        'CREDENTIALS_KEY must be 32 bytes as base64 (openssl rand -base64 32).',
    }),
  // How SMS and WhatsApp messages leave the server.
  //   test: nothing is sent; messages are kept in memory, to try the flow.
  //   none: not connected; messages of these kinds are recorded as not sent.
  // Left empty it is "none" in production and "test" everywhere else.
  MESSAGING_PROVIDER: z.enum(['none', 'test']).optional(),
  // How restaurants pay for their subscription.
  //   test: a built-in stand-in for a gateway, for development and for the
  //         team's server. It takes no real money.
  //   none: online payment is off; payments are recorded by the platform team.
  // Left empty it is "none" in production and "test" everywhere else.
  PAYMENT_PROVIDER: z.enum(['none', 'test']).optional(),
  // Signs the test gateway's messages. Any long random text.
  PAYMENT_TEST_SECRET: z
    .string()
    .optional()
    .transform((v) => v || undefined),
  // Limits on how often one address may sign in, sign up and so on. On
  // everywhere except in automated tests, which sign in hundreds of times.
  RATE_LIMIT: z.enum(['on', 'off']).optional(),
  // How many proxies or load balancers stand in front of the API. Needed to
  // read the real address of a visitor; 0 when the API is reached directly.
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),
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
  const result = envSchema
    .refine(
      (env) => env.STORAGE_DRIVER !== 's3' || Boolean(env.STORAGE_S3_BUCKET),
      {
        path: ['STORAGE_S3_BUCKET'],
        error: 'Required when STORAGE_DRIVER is s3.',
      },
    )
    .safeParse(source);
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
