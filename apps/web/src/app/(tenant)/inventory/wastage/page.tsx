import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { WastagePage } from "@/components/inventory/entries-page";

export const metadata: Metadata = { title: "Wastage" };

export default function Page() {
  return (
    <FreshOnVisit>
      <WastagePage />
    </FreshOnVisit>
  );
}
