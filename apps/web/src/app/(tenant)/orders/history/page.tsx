import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { OrderHistoryPage } from "@/components/orders/order-history";

export const metadata: Metadata = { title: "Past orders" };

export default function Page() {
  return (
    <FreshOnVisit>
      <OrderHistoryPage />
    </FreshOnVisit>
  );
}
