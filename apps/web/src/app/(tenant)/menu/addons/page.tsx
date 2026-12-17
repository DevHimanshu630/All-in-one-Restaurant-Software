import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { AddonsPage } from "@/components/menu/addons";

export const metadata: Metadata = { title: "Add-ons" };

export default function Page() {
  return (
    <FreshOnVisit>
      <AddonsPage />
    </FreshOnVisit>
  );
}
