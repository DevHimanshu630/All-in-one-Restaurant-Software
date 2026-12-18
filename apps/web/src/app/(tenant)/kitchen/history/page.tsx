import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { KitchenHistoryPage } from "@/components/kitchen/kitchen-history";

export const metadata: Metadata = { title: "Kitchen history" };

export default function Page() {
  return (
    <FreshOnVisit>
      <KitchenHistoryPage />
    </FreshOnVisit>
  );
}
