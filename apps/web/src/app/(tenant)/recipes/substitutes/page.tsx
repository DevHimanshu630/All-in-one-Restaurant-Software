import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { SubstitutesPage } from "@/components/recipes/kitchen-pages";

export const metadata: Metadata = { title: "Substitutes" };

export default function Page() {
  return (
    <FreshOnVisit>
      <SubstitutesPage />
    </FreshOnVisit>
  );
}
