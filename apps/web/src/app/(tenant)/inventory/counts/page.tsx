import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { CountsPage } from "@/components/inventory/counts-page";

export const metadata: Metadata = { title: "Stock counts" };

export default function Page() {
  return (
    <FreshOnVisit>
      <CountsPage />
    </FreshOnVisit>
  );
}
