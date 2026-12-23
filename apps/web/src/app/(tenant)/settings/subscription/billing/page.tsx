import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { BillingHistoryPage } from "@/components/subscription/billing-page";

export const metadata: Metadata = { title: "Billing history" };

export default function Page() {
  return (
    <FreshOnVisit>
      <BillingHistoryPage />
    </FreshOnVisit>
  );
}
