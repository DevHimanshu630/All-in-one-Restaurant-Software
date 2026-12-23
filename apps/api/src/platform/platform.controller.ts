import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ApiException, apiErrorSchema } from '../common/api-error.js';
import type { Paginated } from '../common/pagination.js';
import { AnnouncementsService } from './announcements.service.js';
import { type Dashboard, DashboardService } from './dashboard.service.js';
import { PlatformAuditService } from './platform-audit.service.js';
import { PlatformSettingsService } from './platform-settings.service.js';
import {
  CurrentPlatformUser,
  PlatformArea,
  RequirePlatformPermission,
} from './platform.decorators.js';
import {
  activateInput,
  type Announcement,
  type AnnouncementInput,
  announcementInput,
  announcementSchema,
  idParam,
  type InviteInput,
  inviteInput,
  type ListPlatformAuditQuery,
  listPlatformAuditQuery,
  type ListRestaurantsQuery,
  listRestaurantsQuery,
  type Member,
  memberSchema,
  type PlatformAuditEntry,
  platformAuditEntrySchema,
  platformAuditListSchema,
  type RestaurantDetail,
  restaurantDetailSchema,
  restaurantListSchema,
  type RestaurantRow,
  SETTING_SHAPES,
  type SettingKey,
  settingKeyParam,
  type Settings,
  type StatusChange,
  statusChangeSchema,
  suspendInput,
  type TemplateInput,
  templateInput,
  type UpdateMemberInput,
  updateMemberInput,
  usageQuery,
} from './platform.schemas.js';
import type { PlatformAuth } from './platform.types.js';
import { RestaurantsService } from './restaurants.service.js';
import {
  type IntegrationHealth,
  type SystemHealth,
  SystemHealthService,
} from './system-health.service.js';
import { TeamService } from './team.service.js';
import {
  TEMPLATE_KEYS,
  type TemplateKey,
  TemplatesService,
  type TemplateView,
} from './templates.service.js';
import { type UsageReport, UsageService } from './usage.service.js';

const forbidden = {
  status: 403,
  description: 'Not a platform user, or the platform role does not allow it.',
  standardSchema: apiErrorSchema,
};
const templateKeyParam = z.enum(
  TEMPLATE_KEYS as [TemplateKey, ...TemplateKey[]],
  {
    error: 'Unknown message.',
  },
);

@ApiTags('Platform: overview')
@PlatformArea()
@Controller('platform')
export class PlatformOverviewController {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly usage: UsageService,
    private readonly health: SystemHealthService,
  ) {}

  @Get('dashboard')
  @ApiOperation({
    summary: 'Totals for the platform home screen',
    description:
      'Account totals only. Nothing about what a restaurant sells or who its customers are.',
  })
  @ApiResponse({
    status: 200,
    description: 'The totals and three short lists.',
  })
  @ApiResponse(forbidden)
  summary(): Promise<Dashboard> {
    return this.dashboard.summary();
  }

  @Get('usage')
  @RequirePlatformPermission('usage.view')
  @ApiOperation({
    summary: 'How much the platform and each restaurant is used',
    description: 'Counts per day: people signed in, bills, orders, outlets.',
  })
  @ApiResponse({
    status: 200,
    description: 'Totals per day and one row per restaurant.',
  })
  @ApiResponse(forbidden)
  usageReport(
    @Query({ schema: usageQuery }) query: { days: number },
  ): Promise<UsageReport> {
    return this.usage.report(query.days);
  }

  @Post('usage/refresh')
  @RequirePlatformPermission('usage.view')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Work out today’s and yesterday’s usage now',
    description:
      'The same work the hourly job does. Safe to repeat: counts are replaced, never added up twice.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: z.object({ rows: z.number().int() }),
  })
  @ApiResponse(forbidden)
  async refreshUsage(): Promise<{ rows: number }> {
    return { rows: await this.usage.refresh() };
  }

  @Get('health')
  @RequirePlatformPermission('health.view')
  @ApiOperation({
    summary: 'State of the API, database, Redis and background jobs',
  })
  @ApiResponse({
    status: 200,
    description: 'Always answers, also when a part is down.',
  })
  @ApiResponse(forbidden)
  system(): Promise<SystemHealth> {
    return this.health.system();
  }

  @Get('integrations')
  @RequirePlatformPermission('health.view')
  @ApiOperation({
    summary: 'State of the outside services the platform calls',
    description: 'Never shows a key, a password or an address.',
  })
  @ApiResponse({ status: 200, description: 'One entry per service.' })
  @ApiResponse(forbidden)
  async integrations(): Promise<{ data: IntegrationHealth[] }> {
    return { data: await this.health.integrations() };
  }
}

@ApiTags('Platform: restaurants')
@PlatformArea()
@Controller('platform/restaurants')
export class PlatformRestaurantsController {
  constructor(private readonly restaurants: RestaurantsService) {}

  @Get()
  @RequirePlatformPermission('restaurants.view')
  @ApiOperation({
    summary: 'All restaurants on the platform',
    description:
      'Search by restaurant name, owner email or owner mobile number.',
  })
  @ApiResponse({ status: 200, standardSchema: restaurantListSchema })
  @ApiResponse(forbidden)
  list(
    @Query({ schema: listRestaurantsQuery }) query: ListRestaurantsQuery,
  ): Promise<Paginated<RestaurantRow>> {
    return this.restaurants.list(query);
  }

  @Get(':id')
  @RequirePlatformPermission('restaurants.view')
  @ApiOperation({
    summary: 'One restaurant: account, outlets and usage counts',
    description: 'Every call is written to the platform audit log.',
  })
  @ApiResponse({ status: 200, standardSchema: restaurantDetailSchema })
  @ApiResponse(forbidden)
  @ApiResponse({ status: 404, standardSchema: apiErrorSchema })
  detail(
    @CurrentPlatformUser() user: PlatformAuth,
    @Param('id', { schema: idParam }) id: string,
  ): Promise<RestaurantDetail> {
    return this.restaurants.detail(user, id);
  }

  @Post(':id/activate')
  @RequirePlatformPermission('restaurants.activate')
  @HttpCode(200)
  @ApiOperation({ summary: 'Let a suspended restaurant work again' })
  @ApiResponse({ status: 200, standardSchema: statusChangeSchema })
  @ApiResponse(forbidden)
  activate(
    @CurrentPlatformUser() user: PlatformAuth,
    @Param('id', { schema: idParam }) id: string,
    @Body({ schema: activateInput }) input: { note?: string },
  ): Promise<StatusChange> {
    return this.restaurants.activate(user, id, input.note);
  }

  @Post(':id/suspend')
  @RequirePlatformPermission('restaurants.suspend')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Suspend a restaurant',
    description:
      'Blocks access at once and signs its people out. Nothing is deleted. A reason is required.',
  })
  @ApiResponse({ status: 200, standardSchema: statusChangeSchema })
  @ApiResponse(forbidden)
  suspend(
    @CurrentPlatformUser() user: PlatformAuth,
    @Param('id', { schema: idParam }) id: string,
    @Body({ schema: suspendInput }) input: { reason: string },
  ): Promise<StatusChange> {
    return this.restaurants.suspend(user, id, input.reason);
  }
}

@ApiTags('Platform: team')
@PlatformArea()
@RequirePlatformPermission('team.manage')
@Controller('platform/team')
export class PlatformTeamController {
  constructor(private readonly team: TeamService) {}

  @Get()
  @ApiOperation({ summary: 'The platform team' })
  @ApiResponse({
    status: 200,
    standardSchema: z.object({ data: z.array(memberSchema) }),
  })
  @ApiResponse(forbidden)
  async list(
    @CurrentPlatformUser() user: PlatformAuth,
  ): Promise<{ data: Member[] }> {
    return { data: await this.team.list(user) };
  }

  @Post()
  @ApiOperation({
    summary: 'Invite someone to the platform team',
    description: 'They get an email with a link to choose their password.',
  })
  @ApiResponse({ status: 201, standardSchema: memberSchema })
  @ApiResponse(forbidden)
  @ApiResponse({ status: 409, standardSchema: apiErrorSchema })
  invite(
    @CurrentPlatformUser() user: PlatformAuth,
    @Body({ schema: inviteInput }) input: InviteInput,
  ): Promise<Member> {
    return this.team.invite(user, input);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Change a team member’s name or role',
    description: 'The last active owner cannot be given another role.',
  })
  @ApiResponse({ status: 200, standardSchema: memberSchema })
  @ApiResponse(forbidden)
  update(
    @CurrentPlatformUser() user: PlatformAuth,
    @Param('id', { schema: idParam }) id: string,
    @Body({ schema: updateMemberInput }) input: UpdateMemberInput,
  ): Promise<Member> {
    return this.team.update(user, id, input);
  }

  @Post(':id/deactivate')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Stop a team member signing in',
    description:
      'Their open sessions end at once. The last active owner cannot be deactivated.',
  })
  @ApiResponse({ status: 200, standardSchema: memberSchema })
  @ApiResponse(forbidden)
  deactivate(
    @CurrentPlatformUser() user: PlatformAuth,
    @Param('id', { schema: idParam }) id: string,
  ): Promise<Member> {
    return this.team.deactivate(user, id);
  }

  @Post(':id/reactivate')
  @HttpCode(200)
  @ApiOperation({ summary: 'Let a deactivated team member sign in again' })
  @ApiResponse({ status: 200, standardSchema: memberSchema })
  @ApiResponse(forbidden)
  reactivate(
    @CurrentPlatformUser() user: PlatformAuth,
    @Param('id', { schema: idParam }) id: string,
  ): Promise<Member> {
    return this.team.reactivate(user, id);
  }

  @Post(':id/send-link')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Email a fresh link to choose a password',
    description:
      'The invitation again, or a password reset for someone who is active.',
  })
  @ApiResponse({ status: 204, description: 'Sent.' })
  @ApiResponse(forbidden)
  sendLink(
    @CurrentPlatformUser() user: PlatformAuth,
    @Param('id', { schema: idParam }) id: string,
  ): Promise<void> {
    return this.team.resend(user, id);
  }
}

@ApiTags('Platform: settings')
@PlatformArea()
@Controller('platform')
export class PlatformSettingsController {
  constructor(
    private readonly settings: PlatformSettingsService,
    private readonly templates: TemplatesService,
  ) {}

  @Get('settings')
  @RequirePlatformPermission('settings.view', 'settings.manage')
  @ApiOperation({ summary: 'Every platform setting with its current value' })
  @ApiResponse({ status: 200, description: 'One object per setting group.' })
  @ApiResponse(forbidden)
  all(): Promise<Settings> {
    return this.settings.all();
  }

  @Put('settings/:key')
  @RequirePlatformPermission('settings.manage')
  @ApiOperation({
    summary: 'Change one group of settings',
    description:
      'Used by the system without a restart. The old and new values are written to the audit log.',
  })
  @ApiResponse({ status: 200, description: 'The stored values.' })
  @ApiResponse({ status: 400, standardSchema: apiErrorSchema })
  @ApiResponse(forbidden)
  async save(
    @CurrentPlatformUser() user: PlatformAuth,
    @Param('key', { schema: settingKeyParam }) key: SettingKey,
    @Body() body: unknown,
  ): Promise<Settings[SettingKey]> {
    const parsed = SETTING_SHAPES[key].safeParse(body);
    if (!parsed.success)
      throw new ApiException(
        400,
        'VALIDATION_FAILED',
        'Request validation failed',
        parsed.error.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message,
        })),
      );
    return this.settings.save(user, key, parsed.data as never);
  }

  @Get('templates')
  @RequirePlatformPermission('announcements.manage')
  @ApiOperation({ summary: 'The messages the platform sends on its own' })
  @ApiResponse({
    status: 200,
    description: 'Each with its wording and placeholders.',
  })
  @ApiResponse(forbidden)
  async templateList(): Promise<{ data: TemplateView[] }> {
    return { data: await this.templates.list() };
  }

  @Put('templates/:key')
  @RequirePlatformPermission('announcements.manage')
  @ApiOperation({
    summary: 'Change the wording of an automatic message',
    description:
      'Refused when a placeholder is unknown or a required one is missing.',
  })
  @ApiResponse({ status: 200, description: 'The stored wording.' })
  @ApiResponse({ status: 400, standardSchema: apiErrorSchema })
  @ApiResponse(forbidden)
  saveTemplate(
    @CurrentPlatformUser() user: PlatformAuth,
    @Param('key', { schema: templateKeyParam }) key: TemplateKey,
    @Body({ schema: templateInput }) input: TemplateInput,
  ): Promise<TemplateView> {
    return this.templates.save(user, key, input);
  }

  @Delete('templates/:key')
  @RequirePlatformPermission('announcements.manage')
  @HttpCode(200)
  @ApiOperation({ summary: 'Go back to the built-in wording of a message' })
  @ApiResponse({ status: 200, description: 'The built-in wording.' })
  @ApiResponse(forbidden)
  resetTemplate(
    @CurrentPlatformUser() user: PlatformAuth,
    @Param('key', { schema: templateKeyParam }) key: TemplateKey,
  ): Promise<TemplateView> {
    return this.templates.reset(user, key);
  }
}

@ApiTags('Platform: announcements')
@PlatformArea()
@RequirePlatformPermission('announcements.manage')
@Controller('platform/announcements')
export class PlatformAnnouncementsController {
  constructor(private readonly announcements: AnnouncementsService) {}

  @Get()
  @ApiOperation({
    summary: 'Announcements: scheduled, live, ended and cancelled',
  })
  @ApiResponse({
    status: 200,
    standardSchema: z.object({ data: z.array(announcementSchema) }),
  })
  @ApiResponse(forbidden)
  async list(): Promise<{ data: Announcement[] }> {
    return { data: await this.announcements.list() };
  }

  @Post()
  @ApiOperation({
    summary: 'Write an announcement for restaurants',
    description:
      'For every restaurant or for chosen ones, shown between its start and end.',
  })
  @ApiResponse({ status: 201, standardSchema: announcementSchema })
  @ApiResponse(forbidden)
  create(
    @CurrentPlatformUser() user: PlatformAuth,
    @Body({ schema: announcementInput }) input: AnnouncementInput,
  ): Promise<Announcement> {
    return this.announcements.create(user, input);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Change an announcement that has not ended' })
  @ApiResponse({ status: 200, standardSchema: announcementSchema })
  @ApiResponse(forbidden)
  @ApiResponse({ status: 409, standardSchema: apiErrorSchema })
  update(
    @CurrentPlatformUser() user: PlatformAuth,
    @Param('id', { schema: idParam }) id: string,
    @Body({ schema: announcementInput }) input: AnnouncementInput,
  ): Promise<Announcement> {
    return this.announcements.update(user, id, input);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Take an announcement down now' })
  @ApiResponse({ status: 200, standardSchema: announcementSchema })
  @ApiResponse(forbidden)
  cancel(
    @CurrentPlatformUser() user: PlatformAuth,
    @Param('id', { schema: idParam }) id: string,
  ): Promise<Announcement> {
    return this.announcements.cancel(user, id);
  }
}

@ApiTags('Platform: audit log')
@PlatformArea()
@RequirePlatformPermission('audit.view')
@Controller('platform/audit-logs')
export class PlatformAuditController {
  constructor(private readonly audit: PlatformAuditService) {}

  @Get()
  @ApiOperation({
    summary: 'What the platform team did',
    description: 'Entries can only be read. Nothing can edit or delete one.',
  })
  @ApiResponse({ status: 200, standardSchema: platformAuditListSchema })
  @ApiResponse(forbidden)
  list(
    @Query({ schema: listPlatformAuditQuery }) query: ListPlatformAuditQuery,
  ): Promise<Paginated<PlatformAuditEntry>> {
    return this.audit.list(query);
  }

  @Get('export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header(
    'Content-Disposition',
    'attachment; filename="platform-audit-log.csv"',
  )
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'The audit log as a CSV file',
    description:
      'Same filters as the list, up to 10,000 entries. The export is itself logged.',
  })
  @ApiResponse({ status: 200, description: 'A CSV file.' })
  @ApiResponse(forbidden)
  export(
    @CurrentPlatformUser() user: PlatformAuth,
    @Query({ schema: listPlatformAuditQuery }) query: ListPlatformAuditQuery,
  ): Promise<string> {
    return this.audit.exportCsv(user, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One audit entry in full' })
  @ApiResponse({ status: 200, standardSchema: platformAuditEntrySchema })
  @ApiResponse(forbidden)
  @ApiResponse({ status: 404, standardSchema: apiErrorSchema })
  async one(
    @Param('id', { schema: idParam }) id: string,
  ): Promise<PlatformAuditEntry> {
    const entry = await this.audit.one(id);
    if (!entry) throw new ApiException(404, 'NOT_FOUND', 'Entry not found.');
    return entry;
  }
}
