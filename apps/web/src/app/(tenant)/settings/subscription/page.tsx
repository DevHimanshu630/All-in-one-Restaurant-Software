import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { SubscriptionPage } from "@/components/subscription/subscription-page";

export const metadata: Metadata = { title: "Subscription" };

export default function Page() {
  return (
    <FreshOnVisit>
      <SubscriptionPage />
    </FreshOnVisit>
  );
}
