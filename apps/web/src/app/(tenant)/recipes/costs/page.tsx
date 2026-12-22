import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { CostChangesPage } from "@/components/recipes/report-pages";

export const metadata: Metadata = { title: "Cost changes" };

export default function Page() {
  return (
    <FreshOnVisit>
      <CostChangesPage />
    </FreshOnVisit>
  );
}
