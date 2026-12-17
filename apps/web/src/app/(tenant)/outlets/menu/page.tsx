import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { OutletMenuPage } from "@/components/outlets/outlet-menu";

export const metadata: Metadata = { title: "Outlet menu" };

export default function Page() {
  return (
    <FreshOnVisit>
      <OutletMenuPage />
    </FreshOnVisit>
  );
}
