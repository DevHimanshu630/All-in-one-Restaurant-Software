import { api } from "./api";

/** One item of an order exactly as the delivery app sent it. */
export interface DeliveryItem {
  platformItemId: string;
  name: string;
  quantity: number;
  unitPricePaise: number;
  note?: string | null;
  /** False when the item is not matched to the menu, so it is not on the kitchen ticket by itself. */
  matched: boolean;
}

/** What a delivery app sent for an order. Its prices and totals are the app's own. */
export interface DeliveryOrder {
  id: string;
  platform: string;
  platformName: string;
  platformOrderId: string;
  status: "received" | "cancelled";
  orderId: string | null;
  orderNumber: number | null;
  customerName: string | null;
  items: DeliveryItem[];
  amounts: { subtotalPaise: number; discountPaise: number; taxPaise: number; chargesPaise: number; totalPaise: number };
  needsAttention: boolean;
  attentionNote: string | null;
  cancelReason: string | null;
  createdAt: string;
}

export const getDeliveryForOrder = (orderId: string, signal?: AbortSignal) =>
  api<{ data: DeliveryOrder | null }>(`/orders/${orderId}/delivery`, { signal }).then((r) => r.data);
export const listDeliveryAttention = (outletId: string, signal?: AbortSignal) =>
  api<{ data: DeliveryOrder[] }>(`/outlets/${outletId}/delivery-orders?attention=true`, { signal }).then((r) => r.data);
export const markDeliverySeen = (id: string) => api<DeliveryOrder>(`/delivery-orders/${id}/seen`, { method: "POST" });

/** The rows of the app's own sum, leaving out the ones that are zero. */
export function deliveryAmountRows(amounts: DeliveryOrder["amounts"]): { label: string; paise: number }[] {
  return [
    { label: "Items", paise: amounts.subtotalPaise },
    { label: "Discount", paise: -amounts.discountPaise },
    { label: "Taxes", paise: amounts.taxPaise },
    { label: "Packing and delivery", paise: amounts.chargesPaise },
  ].filter((row, index) => index === 0 || row.paise !== 0);
}
