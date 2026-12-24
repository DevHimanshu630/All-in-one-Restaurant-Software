import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentAuth, RequirePermission } from '../auth/auth.decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { apiErrorSchema } from '../common/api-error.js';
import type { Paginated } from '../common/pagination.js';
import {
  PlatformArea,
  RequirePlatformPermission,
} from '../platform/platform.decorators.js';
import {
  type CredentialView,
  CredentialsService,
  type ProviderView,
} from './credentials.service.js';
import {
  type AlertView,
  IntegrationMessagesService,
  type MessageQuery,
  type MessageView,
} from './messages.service.js';

const idParam = z.uuid({ error: 'Invalid id.' });
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'Use the date format YYYY-MM-DD.' })
  .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00+05:30`)), {
    error: 'This is not a real date.',
  });

const saveInput = z.object({
  provider: z
    .string()
    .regex(/^[a-z][a-z0-9_]{1,29}$/, { error: 'Choose a service.' }),
  outletId: z.uuid({ error: 'Invalid outlet.' }).nullable().default(null),
  /** Field values. A secret left empty keeps the value already stored. */
  values: z.record(z.string().max(40), z.string().max(600)),
});
const messagesQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  provider: z
    .string()
    .regex(/^[a-z][a-z0-9_]{1,29}$/)
    .optional(),
  status: z
    .enum(['queued', 'succeeded', 'failed', 'gave_up', 'blocked', 'ignored'])
    .optional(),
  from: day.optional(),
  to: day.optional(),
});
const forbidden = {
  status: 403,
  description: 'The role may not do this.',
  standardSchema: apiErrorSchema,
};

@ApiTags('Connections')
@Controller('integrations')
export class IntegrationsController {
  constructor(
    private readonly credentials: CredentialsService,
    private readonly messages: IntegrationMessagesService,
  ) {}

  @Get('providers')
  @RequirePermission('integrations.credentials')
  @ApiOperation({
    summary: 'The outside services, and which are connected',
    description:
      'For each connection only its plain settings and the last four characters of each secret. A full secret is never returned by any endpoint.',
  })
  @ApiResponse({ status: 200, description: 'One entry per service.' })
  @ApiResponse(forbidden)
  async providers(): Promise<{ data: ProviderView[] }> {
    return { data: await this.credentials.list() };
  }

  @Put('credentials')
  @RequirePermission('integrations.credentials')
  @ApiOperation({
    summary: 'Add or replace the keys of a service',
    description:
      'Secrets are encrypted before they are stored. When replacing, a secret field left empty keeps its value. The next call to the service uses the new keys.',
  })
  @ApiResponse({
    status: 200,
    description: 'The connection, with secrets masked.',
  })
  @ApiResponse({ status: 400, standardSchema: apiErrorSchema })
  @ApiResponse(forbidden)
  save(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: saveInput }) input: z.infer<typeof saveInput>,
  ): Promise<CredentialView> {
    return this.credentials.save(auth, input);
  }

  @Post('credentials/:id/disable')
  @RequirePermission('integrations.credentials')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Switch a connection off without removing its keys',
  })
  @ApiResponse({ status: 200, description: 'The connection.' })
  @ApiResponse(forbidden)
  disable(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idParam }) id: string,
  ): Promise<CredentialView> {
    return this.credentials.setStatus(auth, id, 'disabled');
  }

  @Post('credentials/:id/enable')
  @RequirePermission('integrations.credentials')
  @HttpCode(200)
  @ApiOperation({ summary: 'Switch a connection back on' })
  @ApiResponse({ status: 200, description: 'The connection.' })
  @ApiResponse(forbidden)
  enable(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idParam }) id: string,
  ): Promise<CredentialView> {
    return this.credentials.setStatus(auth, id, 'active');
  }

  @Delete('credentials/:id')
  @RequirePermission('integrations.credentials')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove a connection and its keys' })
  @ApiResponse({ status: 204, description: 'Removed.' })
  @ApiResponse(forbidden)
  remove(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idParam }) id: string,
  ): Promise<void> {
    return this.credentials.remove(auth, id);
  }

  @Get('messages')
  @RequirePermission('integrations.view')
  @ApiOperation({
    summary: 'What went to and came from outside services',
    description:
      'Newest first. Filter by service, status and date (days in India time). Kept for 30 days.',
  })
  @ApiResponse({ status: 200, description: 'One page of messages.' })
  @ApiResponse(forbidden)
  list(
    @Query({ schema: messagesQuery }) query: MessageQuery,
  ): Promise<Paginated<MessageView>> {
    return this.messages.list(query);
  }

  @Get('alerts')
  @RequirePermission('integrations.view')
  @ApiOperation({
    summary: 'Services that keep failing right now',
    description:
      'An alert opens after 5 failures of one service in 15 minutes and closes when it works again.',
  })
  @ApiResponse({ status: 200, description: 'The open alerts.' })
  @ApiResponse(forbidden)
  async alerts(): Promise<{ data: AlertView[] }> {
    return { data: await this.messages.alerts() };
  }

  @Post('messages/:id/retry')
  @RequirePermission('integrations.view')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Send a failed message again',
    description:
      'It is tried again with the same key as before, so the other side can recognise a repeat. Written to the activity log.',
  })
  @ApiResponse({ status: 200, description: 'The message, queued again.' })
  @ApiResponse({
    status: 409,
    description:
      'It already succeeded, or is not something that can be sent again.',
    standardSchema: apiErrorSchema,
  })
  @ApiResponse(forbidden)
  retry(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idParam }) id: string,
  ): Promise<MessageView> {
    return this.messages.retry(auth, id);
  }
}

@ApiTags('Platform: overview')
@PlatformArea()
@Controller('platform/integration-failures')
export class PlatformIntegrationsController {
  constructor(private readonly messages: IntegrationMessagesService) {}

  @Get()
  @RequirePlatformPermission('health.view')
  @ApiOperation({
    summary: 'Failed calls to outside services, across all restaurants',
    description:
      'Which restaurant, which service and the error. Never a secret or a customer’s details.',
  })
  @ApiResponse({
    status: 200,
    description: 'Open alerts and the latest failures.',
  })
  failures() {
    return this.messages.failuresEverywhere();
  }
}
