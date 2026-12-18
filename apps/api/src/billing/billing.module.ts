import { Module } from '@nestjs/common';
import { MenuModule } from '../menu/menu.module.js';
import { OutletsModule } from '../outlets/outlets.module.js';
import { BillsController, OutletBillsController } from './bills.controller.js';
import { BillsService } from './bills.service.js';

@Module({
  imports: [OutletsModule, MenuModule],
  controllers: [OutletBillsController, BillsController],
  providers: [BillsService],
  exports: [BillsService],
})
export class BillingModule {}
