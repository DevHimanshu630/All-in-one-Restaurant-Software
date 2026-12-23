import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import {
  AllowedBeforePasswordChange,
  Public,
} from '../auth/auth.decorators.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import { PlatformSettingsService } from './platform-settings.service.js';
import { AllowedDuringMaintenance } from './platform.decorators.js';

export const noticeSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  body: z.string(),
  level: z.enum(['info', 'warning', 'critical']),
  endsAt: z.iso.datetime(),
});
export type Notice = z.infer<typeof noticeSchema>;

export const platformStatusSchema = z.object({
  maintenance: z.object({ on: z.boolean(), message: z.string() }),
  support: z.object({ email: z.string(), phone: z.string() }),
});

/**
 * What a restaurant is told by the platform. This is the restaurant side: it
 * reads through the restaurant's own database connection, so row-level
 * security decides which "selected restaurants" announcements it can see.
 */
@ApiTags('Platform notices')
@Controller()
export class NoticesController {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly settings: PlatformSettingsService,
  ) {}

  @Get('announcements')
  @AllowedBeforePasswordChange()
  @ApiOperation({
    summary: 'Announcements from the platform for this restaurant, live now',
    description:
      'Everyone signed in sees them. Only announcements sent to all restaurants or to this one, between their start and end time.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: z.object({ data: z.array(noticeSchema) }),
  })
  async announcements(): Promise<{ data: Notice[] }> {
    const now = new Date();
    const rows = await this.tenantDb.run((trx) =>
      trx
        .selectFrom('announcements')
        .select(['id', 'title', 'body', 'level', 'ends_at'])
        .where('cancelled_at', 'is', null)
        .where('starts_at', '<=', now)
        .where('ends_at', '>', now)
        .where((eb) =>
          eb.or([
            eb('audience', '=', 'all'),
            eb.exists(
              // Row-level security leaves only this restaurant's rows here.
              eb
                .selectFrom('announcement_tenants')
                .select('announcement_tenants.tenant_id')
                .whereRef(
                  'announcement_tenants.announcement_id',
                  '=',
                  'announcements.id',
                ),
            ),
          ]),
        )
        .orderBy('starts_at', 'desc')
        .limit(10)
        .execute(),
    );
    return {
      data: rows.map((row) => ({
        id: row.id,
        title: row.title,
        body: row.body,
        level: row.level,
        endsAt: row.ends_at.toISOString(),
      })),
    };
  }

  @Get('platform-status')
  @Public()
  @AllowedDuringMaintenance()
  @ApiOperation({
    summary: 'Whether the product is in maintenance, and how to reach support',
    description:
      'Needs no sign-in. The web app shows the maintenance message from here.',
  })
  @ApiResponse({ status: 200, standardSchema: platformStatusSchema })
  async status(): Promise<z.infer<typeof platformStatusSchema>> {
    const { maintenance, support } = await this.settings.all();
    return { maintenance, support };
  }
}
