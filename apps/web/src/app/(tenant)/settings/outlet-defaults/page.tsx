import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { OutletDefaultsPage } from "@/components/outlets/outlet-settings";

export const metadata: Metadata = { title: "Defaults for all outlets" };

export default function Page() {
  return (
    <FreshOnVisit>
      <OutletDefaultsPage />
    </FreshOnVisit>
  );
}
