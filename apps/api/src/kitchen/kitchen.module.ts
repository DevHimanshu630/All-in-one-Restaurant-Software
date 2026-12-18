import { Module } from '@nestjs/common';
import { OrdersModule } from '../orders/orders.module.js';
import { OutletsModule } from '../outlets/outlets.module.js';
import { KitchenCoreModule } from './kitchen-core.module.js';
import {
  KitchenController,
  OutletKitchenController,
} from './kitchen.controller.js';
import { KitchenService } from './kitchen.service.js';

@Module({
  imports: [OutletsModule, OrdersModule, KitchenCoreModule],
  controllers: [OutletKitchenController, KitchenController],
  providers: [KitchenService],
})
export class KitchenModule {}
