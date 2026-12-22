import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { ConsumptionPage } from "@/components/recipes/report-pages";

export const metadata: Metadata = { title: "Consumption" };

export default function Page() {
  return (
    <FreshOnVisit>
      <ConsumptionPage />
    </FreshOnVisit>
  );
}
