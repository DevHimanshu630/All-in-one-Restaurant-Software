import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Post,
  Put,
  type RawBodyRequest,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import {
  CurrentAuth,
  Public,
  RequirePermission,
} from '../auth/auth.decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException, apiErrorSchema } from '../common/api-error.js';
import { AllowedDuringMaintenance } from '../platform/platform.decorators.js';
import type { Rules } from './message-types.js';
import {
  type NotificationSettings,
  NotificationsService,
} from './notifications.service.js';

const rule = z.object({
  on: z.boolean(),
  templateId: z.string().max(30).optional(),
  text: z.string().max(1000).optional(),
  template: z.string().max(100).optional(),
  language: z.string().max(10).optional(),
});
const settingsInput = z.object({
  senderName: z
    .string()
    .trim()
    .max(60, { error: 'Use at most 60 characters.' })
    .default(''),
  replyTo: z
    .union([z.literal(''), z.email({ error: 'Enter a valid email address.' })])
    .default(''),
  rules: z
    .object({
      email: z.record(z.string(), rule).optional(),
      sms: z.record(z.string(), rule).optional(),
      whatsapp: z.record(z.string(), rule).optional(),
    })
    .default({}),
});
const testInput = z.object({
  to: z.email({ error: 'Enter a valid email address.' }),
});
const forbidden = {
  status: 403,
  description: 'Only owners and managers.',
  standardSchema: apiErrorSchema,
};

@ApiTags('Customer messages')
@Controller('notifications')
@RequirePermission('integrations.view')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get('settings')
  @ApiOperation({
    summary: 'Which messages customers get, and by which channel',
  })
  @ApiResponse({
    status: 200,
    description:
      'The settings, the kinds of message and which channels are ready.',
  })
  @ApiResponse(forbidden)
  get(@CurrentAuth() auth: AuthContext): Promise<NotificationSettings> {
    return this.notifications.settings(auth);
  }

  @Put('settings')
  @ApiOperation({
    summary: 'Choose which messages are sent',
    description:
      'A message that is switched off is not sent. An SMS needs its DLT template ID and the registered text; a WhatsApp message needs the name of its approved template. Changes are written to the activity log.',
  })
  @ApiResponse({ status: 200, description: 'The stored settings.' })
  @ApiResponse({ status: 400, standardSchema: apiErrorSchema })
  @ApiResponse(forbidden)
  save(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: settingsInput }) input: z.infer<typeof settingsInput>,
  ): Promise<NotificationSettings> {
    return this.notifications.save(auth, {
      ...input,
      rules: input.rules as Rules,
    });
  }

  @Post('test-email')
  @HttpCode(202)
  @ApiOperation({
    summary: 'Send a test email with your sender name',
    description:
      'Queued like every other message; see how it went under Connections.',
  })
  @ApiResponse({ status: 202, description: 'Queued.' })
  @ApiResponse(forbidden)
  async test(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: testInput }) input: { to: string },
  ): Promise<{ queued: true }> {
    await this.notifications.testEmail(auth, input.to);
    return { queued: true };
  }
}

@ApiTags('Customer messages')
@Controller('whatsapp')
export class WhatsAppWebhookController {
  constructor(private readonly notifications: NotificationsService) {}

  @Post('webhook')
  @Public()
  @AllowedDuringMaintenance()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Delivery reports from WhatsApp',
    description:
      'Called by WhatsApp. The signature is checked with the secret of the restaurant the report is for; a wrong one is rejected. The same report twice changes nothing.',
  })
  @ApiResponse({ status: 200, description: 'Handled.' })
  @ApiResponse({ status: 401, standardSchema: apiErrorSchema })
  async report(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-hub-signature-256') signature: string | undefined,
  ): Promise<{ outcome: string }> {
    const raw = req.rawBody?.toString('utf8') ?? JSON.stringify(req.body ?? {});
    const outcome = await this.notifications.whatsappReport(raw, signature);
    if (outcome === 'bad_signature')
      throw new ApiException(
        401,
        'BAD_SIGNATURE',
        'The signature is not valid.',
      );
    return { outcome };
  }
}
