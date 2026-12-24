import { Global, Module } from '@nestjs/common';
import { CredentialsService } from './credentials.service.js';
import {
  IntegrationsController,
  PlatformIntegrationsController,
} from './integrations.controller.js';
import { IntegrationMessagesService } from './messages.service.js';

/**
 * What every connection to an outside service shares: the place the keys are
 * kept, and the record and queue of what goes out and comes in. The
 * integrations themselves (payments, messaging, delivery apps) build on it.
 */
@Global()
@Module({
  controllers: [IntegrationsController, PlatformIntegrationsController],
  providers: [CredentialsService, IntegrationMessagesService],
  exports: [CredentialsService, IntegrationMessagesService],
})
export class IntegrationsModule {}
