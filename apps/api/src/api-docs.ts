import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { Env } from './config/env.js';

export const API_DOCS_PATH = 'api/docs';

/**
 * Serves interactive API documentation at /api/docs (and the raw OpenAPI
 * document at /api/docs-json). Never served in production: the document
 * describes every endpoint and would help an attacker map the API.
 */
export function setupApiDocs(app: INestApplication, env: Env): boolean {
  if (env.NODE_ENV === 'production') return false;

  const config = new DocumentBuilder()
    .setTitle('RMS API')
    .setDescription(
      'Restaurant Management SaaS. All routes start with /api/v1. ' +
        'Errors use one format: { error: { code, message, details?, requestId } }. ' +
        'Money is a whole number of paise. Dates are ISO 8601 in UTC.',
    )
    .setVersion('1')
    .build();

  SwaggerModule.setup(
    API_DOCS_PATH,
    app,
    () => SwaggerModule.createDocument(app, config),
    { customSiteTitle: 'RMS API docs' },
  );
  return true;
}
