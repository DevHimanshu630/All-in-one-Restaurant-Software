import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { ProductionPage } from "@/components/recipes/kitchen-pages";

export const metadata: Metadata = { title: "Made in kitchen" };

export default function Page() {
  return (
    <FreshOnVisit>
      <ProductionPage />
    </FreshOnVisit>
  );
}
