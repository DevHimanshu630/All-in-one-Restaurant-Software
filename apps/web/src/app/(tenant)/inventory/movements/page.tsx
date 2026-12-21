import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { MovementsPage } from "@/components/inventory/records-pages";

export const metadata: Metadata = { title: "Stock movements" };

export default function Page() {
  return (
    <FreshOnVisit>
      <MovementsPage />
    </FreshOnVisit>
  );
}
