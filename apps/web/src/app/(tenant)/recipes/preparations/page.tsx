import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { TargetsPage } from "@/components/recipes/targets-page";

export const metadata: Metadata = { title: "Preparations" };

export default function Page() {
  return (
    <FreshOnVisit>
      <TargetsPage kind="preparation" />
    </FreshOnVisit>
  );
}
