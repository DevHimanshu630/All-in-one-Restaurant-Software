import type { Metadata } from "next";
import { Suspense } from "react";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { OrdersPage } from "@/components/purchasing/orders-page";

export const metadata: Metadata = { title: "Purchase orders" };

export default function Page() {
  return (
    // The page reads `?open=` from the address, which needs a boundary.
    <Suspense>
      <FreshOnVisit>
        <OrdersPage />
      </FreshOnVisit>
    </Suspense>
  );
}
