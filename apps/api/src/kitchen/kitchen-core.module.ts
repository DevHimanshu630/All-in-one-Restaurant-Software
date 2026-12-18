import { Module } from '@nestjs/common';
import { OutletsModule } from '../outlets/outlets.module.js';
import { StationsService } from './stations.service.js';
import { TicketsService } from './tickets.service.js';

/**
 * Stations and tickets, without the kitchen's own screens. Orders make and
 * cancel tickets through this module; the kitchen module builds on both.
 */
@Module({
  imports: [OutletsModule],
  providers: [StationsService, TicketsService],
  exports: [StationsService, TicketsService],
})
export class KitchenCoreModule {}
