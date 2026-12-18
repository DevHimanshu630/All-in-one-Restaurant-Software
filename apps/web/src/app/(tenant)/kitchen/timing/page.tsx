import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { KitchenTimingPage } from "@/components/kitchen/kitchen-timing";

export const metadata: Metadata = { title: "Preparation time" };

export default function Page() {
  return (
    <FreshOnVisit>
      <KitchenTimingPage />
    </FreshOnVisit>
  );
}
