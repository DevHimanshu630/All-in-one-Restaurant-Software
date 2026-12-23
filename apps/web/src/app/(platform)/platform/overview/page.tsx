import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { OverviewPage } from "@/components/platform/overview-page";

export const metadata: Metadata = { title: "Platform overview" };

export default function Page() {
  return (
    <FreshOnVisit>
      <OverviewPage />
    </FreshOnVisit>
  );
}
