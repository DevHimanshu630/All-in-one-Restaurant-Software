import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { BillHistoryPage } from "@/components/pos/bill-history";

export const metadata: Metadata = { title: "Billing history" };

export default function Page() {
  return (
    <FreshOnVisit>
      <BillHistoryPage />
    </FreshOnVisit>
  );
}
