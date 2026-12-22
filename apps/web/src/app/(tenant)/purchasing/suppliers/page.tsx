import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { SuppliersPage } from "@/components/purchasing/suppliers-page";

export const metadata: Metadata = { title: "Suppliers" };

export default function Page() {
  return (
    <FreshOnVisit>
      <SuppliersPage />
    </FreshOnVisit>
  );
}
