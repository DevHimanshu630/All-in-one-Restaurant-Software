import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { TargetsPage } from "@/components/recipes/targets-page";

export const metadata: Metadata = { title: "Recipes" };

export default function Page() {
  return (
    <FreshOnVisit>
      <TargetsPage kind="dish" />
    </FreshOnVisit>
  );
}
