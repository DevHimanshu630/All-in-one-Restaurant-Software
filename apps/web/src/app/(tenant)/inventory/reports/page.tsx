import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { ReportsPage } from "@/components/inventory/records-pages";

export const metadata: Metadata = { title: "Inventory reports" };

export default function Page() {
  return (
    <FreshOnVisit>
      <ReportsPage />
    </FreshOnVisit>
  );
}
