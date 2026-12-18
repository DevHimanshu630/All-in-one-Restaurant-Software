import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { TablesPage } from "@/components/orders/tables-page";

export const metadata: Metadata = { title: "Tables" };

export default function Page() {
  return (
    <FreshOnVisit>
      <TablesPage />
    </FreshOnVisit>
  );
}
