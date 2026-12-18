import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { OrdersPage } from "@/components/orders/orders-board";

export const metadata: Metadata = { title: "Orders" };

export default function Page() {
  return (
    <FreshOnVisit>
      <OrdersPage />
    </FreshOnVisit>
  );
}
