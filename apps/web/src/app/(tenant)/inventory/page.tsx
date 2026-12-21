import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { StockPage } from "@/components/inventory/stock-page";

export const metadata: Metadata = { title: "Inventory" };

export default function Page() {
  return (
    <FreshOnVisit>
      <StockPage />
    </FreshOnVisit>
  );
}
