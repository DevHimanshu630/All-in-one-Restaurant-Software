import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { OutletPricesPage } from "@/components/menu/outlet-prices";

export const metadata: Metadata = { title: "Prices by outlet" };

export default function Page() {
  return (
    <FreshOnVisit>
      <OutletPricesPage />
    </FreshOnVisit>
  );
}
