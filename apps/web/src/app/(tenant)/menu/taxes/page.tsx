import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { TaxRatesPage } from "@/components/menu/tax-rates";

export const metadata: Metadata = { title: "GST rates" };

export default function Page() {
  return (
    <FreshOnVisit>
      <TaxRatesPage />
    </FreshOnVisit>
  );
}
