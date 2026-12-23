import './config/load-env.js';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { setupApiDocs } from './api-docs.js';
import { AppModule, ObserveInstrument } from './app.module.js';
import { type Env, InvalidEnvError, parseEnv } from './config/env.js';
import { configureApp, initApp } from './configure-app.js';
import { JsonLogger } from './logging/json-logger.js';
import { setupSentry } from './logging/sentry.js';

async function bootstrap(env: Env) {
  const errorTracking = setupSentry(env);
  const app = await NestFactory.create(AppModule, {
    logger: new JsonLogger({ level: env.LOG_LEVEL, format: env.LOG_FORMAT }),
    instrument: ObserveInstrument,
    abortOnError: false,
    // Live-update streams stay open for hours. Without this a stop or a
    // restart waits for every one of them to end by itself.
    forceCloseConnections: true,
    // The payment gateway signs the exact bytes it sends; keep them to check.
    rawBody: true,
  });
  configureApp(app);
  const docs = setupApiDocs(app, env);
  await initApp(app);
  await app.listen(env.PORT);
  const logger = new Logger('Bootstrap');
  logger.log(
    `API listening on http://localhost:${env.PORT}/api/v1 (${env.NODE_ENV})`,
  );
  if (docs) logger.log(`API docs at http://localhost:${env.PORT}/api/docs`);
  logger.log(
    errorTracking
      ? 'Error tracking: Sentry is on'
      : 'Error tracking: off (SENTRY_DSN is not set)',
  );
}

try {
  // Check the environment before Nest starts, so a problem is one clear message.
  await bootstrap(parseEnv());
} catch (error) {
  // Start-up problems should read as one clear message, not a stack trace.
  if (error instanceof InvalidEnvError) {
    console.error(`\n${error.message}\n`);
  } else if ((error as { code?: string }).code === 'EADDRINUSE') {
    console.error(
      `\nPort ${(error as { port?: number }).port} is already in use. ` +
        'Another copy of the API is probably running (for example "pnpm dev" in another terminal). Stop it, or set a different PORT in .env.\n',
    );
  } else {
    console.error(error);
  }
  process.exit(1);
}
