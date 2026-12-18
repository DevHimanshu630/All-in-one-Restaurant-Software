import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { OutletKitchenPage } from "@/components/outlets/outlet-kitchen";

export const metadata: Metadata = { title: "Outlet kitchen" };

export default function Page() {
  return (
    <FreshOnVisit>
      <OutletKitchenPage />
    </FreshOnVisit>
  );
}
