import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { CustomerMessagesPage } from "@/components/notifications/customer-messages-page";

export const metadata: Metadata = { title: "Customer messages" };

export default function Page() {
  return (
    <FreshOnVisit>
      <CustomerMessagesPage />
    </FreshOnVisit>
  );
}
