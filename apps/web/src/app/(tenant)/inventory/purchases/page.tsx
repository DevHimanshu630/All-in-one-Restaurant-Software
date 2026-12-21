import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { PurchasesPage } from "@/components/inventory/purchases-page";

export const metadata: Metadata = { title: "Purchases" };

export default function Page() {
  return (
    <FreshOnVisit>
      <PurchasesPage />
    </FreshOnVisit>
  );
}
