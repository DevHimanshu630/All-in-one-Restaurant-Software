import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { ItemsPage } from "@/components/inventory/items-page";

export const metadata: Metadata = { title: "Inventory items" };

export default function Page() {
  return (
    <FreshOnVisit>
      <ItemsPage />
    </FreshOnVisit>
  );
}
