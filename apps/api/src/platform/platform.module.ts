import { Module } from '@nestjs/common';
import { AnnouncementsService } from './announcements.service.js';
import { DashboardService } from './dashboard.service.js';
import { NoticesController } from './notices.controller.js';
import { PlatformAuthController } from './platform-auth.controller.js';
import { PlatformAuthService } from './platform-auth.service.js';
import {
  PlatformAnnouncementsController,
  PlatformAuditController,
  PlatformOverviewController,
  PlatformRestaurantsController,
  PlatformSettingsController,
  PlatformTeamController,
} from './platform.controller.js';
import { RestaurantsService } from './restaurants.service.js';
import { SystemHealthService } from './system-health.service.js';
import { TeamService } from './team.service.js';
import { TemplatesService } from './templates.service.js';
import { UsageService } from './usage.service.js';

/**
 * The platform administrator ("super admin") area: everything under
 * /api/v1/platform, plus the two restaurant-side endpoints that show what
 * the platform says (announcements, maintenance).
 *
 * Every controller here except NoticesController is marked @PlatformArea(),
 * which makes the auth guard ask for a platform session.
 */
@Module({
  controllers: [
    PlatformAuthController,
    PlatformOverviewController,
    PlatformRestaurantsController,
    PlatformTeamController,
    PlatformSettingsController,
    PlatformAnnouncementsController,
    PlatformAuditController,
    NoticesController,
  ],
  providers: [
    PlatformAuthService,
    TeamService,
    RestaurantsService,
    DashboardService,
    TemplatesService,
    AnnouncementsService,
    UsageService,
    SystemHealthService,
  ],
  exports: [PlatformAuthService, UsageService],
})
export class PlatformModule {}
