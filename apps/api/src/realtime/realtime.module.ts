import { Global, Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { OutletsModule } from '../outlets/outlets.module.js';
import {
  OutletStreamGuard,
  RealtimeController,
} from './realtime.controller.js';
import { RealtimeInterceptor } from './realtime.interceptor.js';
import { RealtimeService } from './realtime.service.js';

@Global()
@Module({
  imports: [OutletsModule],
  controllers: [RealtimeController],
  providers: [
    RealtimeService,
    OutletStreamGuard,
    { provide: APP_INTERCEPTOR, useClass: RealtimeInterceptor },
  ],
  exports: [RealtimeService],
})
export class RealtimeModule {}
