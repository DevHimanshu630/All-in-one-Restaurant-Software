import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { OpeningPage } from "@/components/inventory/opening-page";

export const metadata: Metadata = { title: "Opening stock" };

export default function Page() {
  return (
    <FreshOnVisit>
      <OpeningPage />
    </FreshOnVisit>
  );
}
