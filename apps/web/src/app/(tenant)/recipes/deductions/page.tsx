import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { DeductionsPage } from "@/components/recipes/report-pages";

export const metadata: Metadata = { title: "Not deducted" };

export default function Page() {
  return (
    <FreshOnVisit>
      <DeductionsPage />
    </FreshOnVisit>
  );
}
