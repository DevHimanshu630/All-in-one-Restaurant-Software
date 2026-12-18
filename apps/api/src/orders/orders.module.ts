import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module.js';
import { KitchenCoreModule } from '../kitchen/kitchen-core.module.js';
import { MenuModule } from '../menu/menu.module.js';
import { OutletsModule } from '../outlets/outlets.module.js';
import { CustomersService } from './customers.service.js';
import {
  CustomersController,
  OrdersController,
  OutletOrdersController,
  TablesController,
} from './orders.controller.js';
import { OrdersService } from './orders.service.js';
import { TablesService } from './tables.service.js';

@Module({
  imports: [OutletsModule, MenuModule, BillingModule, KitchenCoreModule],
  controllers: [
    OutletOrdersController,
    OrdersController,
    TablesController,
    CustomersController,
  ],
  providers: [OrdersService, TablesService, CustomersService],
  exports: [OrdersService],
})
export class OrdersModule {}
