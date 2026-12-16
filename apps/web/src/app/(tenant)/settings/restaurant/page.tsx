import type { Metadata } from "next";
import { RestaurantProfilePage } from "@/components/restaurant/restaurant-profile";
import { FreshOnVisit } from "@/components/fresh-on-visit";

export const metadata: Metadata = { title: "Restaurant profile" };

export default function Page() {
  return (
    <FreshOnVisit>
      <RestaurantProfilePage />
    </FreshOnVisit>
  );
}
