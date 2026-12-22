import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module.js';
import { OutletsModule } from '../outlets/outlets.module.js';
import {
  OutletPurchasingController,
  PurchasingController,
} from './purchasing.controller.js';
import { PurchaseOrdersService } from './purchase-orders.service.js';
import { RequisitionsService } from './requisitions.service.js';
import { SuppliersService } from './suppliers.service.js';

/**
 * The paperwork before goods arrive: who the restaurant buys from, what the
 * kitchen asks for and the purchase orders sent to suppliers. Nothing here
 * changes stock; receiving goods does (Inventory, Purchases).
 */
@Module({
  imports: [OutletsModule, InventoryModule],
  controllers: [PurchasingController, OutletPurchasingController],
  providers: [SuppliersService, RequisitionsService, PurchaseOrdersService],
})
export class PurchasingModule {}
