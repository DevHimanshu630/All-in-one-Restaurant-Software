import type { Metadata } from "next";
import { OutletsPage } from "@/components/outlets/outlets-page";
import { FreshOnVisit } from "@/components/fresh-on-visit";

export const metadata: Metadata = { title: "Outlets" };

export default function Page() {
  return (
    <FreshOnVisit>
      <OutletsPage />
    </FreshOnVisit>
  );
}
