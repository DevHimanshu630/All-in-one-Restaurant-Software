import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { RestaurantsPage } from "@/components/platform/restaurants-page";

export const metadata: Metadata = { title: "Restaurants" };

export default function Page() {
  return (
    <FreshOnVisit>
      <RestaurantsPage />
    </FreshOnVisit>
  );
}
