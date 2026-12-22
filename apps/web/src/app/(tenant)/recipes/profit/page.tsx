import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { ProfitPage } from "@/components/recipes/report-pages";

export const metadata: Metadata = { title: "Profit by dish" };

export default function Page() {
  return (
    <FreshOnVisit>
      <ProfitPage />
    </FreshOnVisit>
  );
}
