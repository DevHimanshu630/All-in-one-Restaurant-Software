import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { ValuationPage } from "@/components/inventory/records-pages";

export const metadata: Metadata = { title: "Stock valuation" };

export default function Page() {
  return (
    <FreshOnVisit>
      <ValuationPage />
    </FreshOnVisit>
  );
}
