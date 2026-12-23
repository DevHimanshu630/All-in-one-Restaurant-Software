import { Global, Module } from '@nestjs/common';
import { MonitoringService } from './monitoring.service.js';
import { PlatformAuditService } from './platform-audit.service.js';
import { PlatformSettingsService } from './platform-settings.service.js';

/**
 * The parts of the platform area that the rest of the API also needs: the
 * settings (maintenance mode, support contact), the platform audit log and
 * the record of how outside services and jobs are doing.
 */
@Global()
@Module({
  providers: [PlatformAuditService, PlatformSettingsService, MonitoringService],
  exports: [PlatformAuditService, PlatformSettingsService, MonitoringService],
})
export class PlatformCoreModule {}
