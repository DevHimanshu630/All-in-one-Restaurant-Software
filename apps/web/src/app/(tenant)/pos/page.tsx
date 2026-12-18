import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { PosPage } from "@/components/pos/pos-page";

export const metadata: Metadata = { title: "POS & Billing" };

export default function Page() {
  return (
    <FreshOnVisit>
      <PosPage />
    </FreshOnVisit>
  );
}
