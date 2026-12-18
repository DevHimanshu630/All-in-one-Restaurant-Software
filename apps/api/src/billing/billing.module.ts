import { Module } from '@nestjs/common';
import { MenuModule } from '../menu/menu.module.js';
import { OutletsModule } from '../outlets/outlets.module.js';
import { BillsController, OutletBillsController } from './bills.controller.js';
import { BillsService } from './bills.service.js';
import { CashRegisterController } from './cash-register.controller.js';
import { CashRegisterService } from './cash-register.service.js';
import { PaymentsService } from './payments.service.js';

@Module({
  imports: [OutletsModule, MenuModule],
  controllers: [OutletBillsController, BillsController, CashRegisterController],
  providers: [BillsService, CashRegisterService, PaymentsService],
  exports: [BillsService],
})
export class BillingModule {}
