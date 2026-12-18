import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { OutletPrintersPage } from "@/components/outlets/outlet-printers";

export const metadata: Metadata = { title: "Outlet printers" };

export default function Page() {
  return (
    <FreshOnVisit>
      <OutletPrintersPage />
    </FreshOnVisit>
  );
}
