import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { AddonFormPage } from "@/components/menu/addons";

export const metadata: Metadata = { title: "Add-on group" };

export default function Page() {
  return (
    <FreshOnVisit>
      <AddonFormPage />
    </FreshOnVisit>
  );
}
