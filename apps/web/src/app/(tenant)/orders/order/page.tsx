import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { OrderPage } from "@/components/orders/order-screen";

export const metadata: Metadata = { title: "Order" };

export default function Page() {
  return (
    <FreshOnVisit>
      <OrderPage />
    </FreshOnVisit>
  );
}
