import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { BillDetailPage } from "@/components/pos/bill-detail";

export const metadata: Metadata = { title: "Bill" };

export default function Page() {
  return (
    <FreshOnVisit>
      <BillDetailPage />
    </FreshOnVisit>
  );
}
