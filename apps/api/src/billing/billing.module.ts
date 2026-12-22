import { Module } from '@nestjs/common';
import { MenuModule } from '../menu/menu.module.js';
import { OutletsModule } from '../outlets/outlets.module.js';
import { RecipesModule } from '../recipes/recipes.module.js';
import { BillsController, OutletBillsController } from './bills.controller.js';
import { BillHistoryService } from './bill-history.service.js';
import { BillsService } from './bills.service.js';
import { RefundsService } from './refunds.service.js';
import { CashRegisterController } from './cash-register.controller.js';
import { CashRegisterService } from './cash-register.service.js';
import { PaymentsService } from './payments.service.js';
import {
  OutletPrintersController,
  PrintersController,
} from './printers.controller.js';
import { PrintersService } from './printers.service.js';

@Module({
  imports: [OutletsModule, MenuModule, RecipesModule],
  controllers: [
    OutletBillsController,
    BillsController,
    CashRegisterController,
    OutletPrintersController,
    PrintersController,
  ],
  providers: [
    BillsService,
    CashRegisterService,
    PaymentsService,
    RefundsService,
    BillHistoryService,
    PrintersService,
  ],
  exports: [BillsService],
})
export class BillingModule {}
