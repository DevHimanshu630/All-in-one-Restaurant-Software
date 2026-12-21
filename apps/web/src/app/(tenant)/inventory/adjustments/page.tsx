import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { AdjustmentsPage } from "@/components/inventory/entries-page";

export const metadata: Metadata = { title: "Stock adjustments" };

export default function Page() {
  return (
    <FreshOnVisit>
      <AdjustmentsPage />
    </FreshOnVisit>
  );
}
