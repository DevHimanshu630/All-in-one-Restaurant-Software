import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { ExpiryPage } from "@/components/inventory/records-pages";

export const metadata: Metadata = { title: "Expiry" };

export default function Page() {
  return (
    <FreshOnVisit>
      <ExpiryPage />
    </FreshOnVisit>
  );
}
