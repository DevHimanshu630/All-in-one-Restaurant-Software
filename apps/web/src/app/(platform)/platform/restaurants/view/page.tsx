import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { RestaurantDetailPage } from "@/components/platform/restaurant-detail";

export const metadata: Metadata = { title: "Restaurant" };

// The restaurant is named in the address as ?id=…, like every other record page.
export default function Page() {
  return (
    <FreshOnVisit>
      <RestaurantDetailPage />
    </FreshOnVisit>
  );
}
