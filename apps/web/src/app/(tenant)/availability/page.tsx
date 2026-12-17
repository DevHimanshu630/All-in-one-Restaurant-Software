import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { AvailabilityPage } from "@/components/menu/availability";

export const metadata: Metadata = { title: "Availability" };

export default function Page() {
  return (
    <FreshOnVisit>
      <AvailabilityPage />
    </FreshOnVisit>
  );
}
