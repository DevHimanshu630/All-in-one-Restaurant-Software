import './config/load-env.js';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule, ObserveInstrument } from './app.module.js';
import { ENV, type Env, InvalidEnvError, parseEnv } from './config/env.js';
import { configureApp } from './configure-app.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    instrument: ObserveInstrument,
    abortOnError: false,
  });
  configureApp(app);
  const env = app.get<Env>(ENV);
  await app.listen(env.PORT);
  new Logger('Bootstrap').log(
    `API listening on http://localhost:${env.PORT}/api/v1 (${env.NODE_ENV})`,
  );
}

try {
  // Check the environment before Nest starts, so a problem is one clear message.
  parseEnv();
  await bootstrap();
} catch (error) {
  // A missing or invalid variable should read as one clear message, not a stack trace.
  console.error(
    error instanceof InvalidEnvError ? `\n${error.message}\n` : error,
  );
  process.exit(1);
}
