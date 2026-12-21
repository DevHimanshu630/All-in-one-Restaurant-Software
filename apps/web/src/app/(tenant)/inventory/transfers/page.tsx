import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { TransfersPage } from "@/components/inventory/transfers-page";

export const metadata: Metadata = { title: "Stock transfers" };

export default function Page() {
  return (
    <FreshOnVisit>
      <TransfersPage />
    </FreshOnVisit>
  );
}
