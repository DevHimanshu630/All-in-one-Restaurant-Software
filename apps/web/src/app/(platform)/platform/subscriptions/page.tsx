import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { SubscriptionsPage } from "@/components/platform/subscriptions-page";

export const metadata: Metadata = { title: "Subscriptions" };

export default function Page() {
  return (
    <FreshOnVisit>
      <SubscriptionsPage />
    </FreshOnVisit>
  );
}
