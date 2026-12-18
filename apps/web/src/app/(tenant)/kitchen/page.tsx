import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { KitchenPage } from "@/components/kitchen/kitchen-board";

export const metadata: Metadata = { title: "Kitchen" };

export default function Page() {
  return (
    <FreshOnVisit>
      <KitchenPage />
    </FreshOnVisit>
  );
}
