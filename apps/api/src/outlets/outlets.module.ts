import { Module } from '@nestjs/common';
import {
  OutletDefaultsController,
  OutletSettingsController,
} from './outlet-settings.controller.js';
import { OutletAccessService } from './outlet-access.service.js';
import { OutletSettingsService } from './outlet-settings.service.js';
import { OutletsController } from './outlets.controller.js';
import { OutletsService } from './outlets.service.js';

@Module({
  controllers: [
    OutletsController,
    OutletSettingsController,
    OutletDefaultsController,
  ],
  providers: [OutletsService, OutletSettingsService, OutletAccessService],
  exports: [OutletsService, OutletSettingsService, OutletAccessService],
})
export class OutletsModule {}
