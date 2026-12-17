import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { OutletHoursPage } from "@/components/outlets/outlet-hours";

export const metadata: Metadata = { title: "Opening hours" };

export default function Page() {
  return (
    <FreshOnVisit>
      <OutletHoursPage />
    </FreshOnVisit>
  );
}
