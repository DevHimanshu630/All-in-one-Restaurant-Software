import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { PlansPage } from "@/components/platform/plans-page";

export const metadata: Metadata = { title: "Plans" };

export default function Page() {
  return (
    <FreshOnVisit>
      <PlansPage />
    </FreshOnVisit>
  );
}
