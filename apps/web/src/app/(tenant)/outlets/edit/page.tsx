import type { Metadata } from "next";
import { OutletFormPage } from "@/components/outlets/outlet-form";
import { FreshOnVisit } from "@/components/fresh-on-visit";

export const metadata: Metadata = { title: "Outlet" };

export default function Page() {
  return (
    <FreshOnVisit>
      <OutletFormPage />
    </FreshOnVisit>
  );
}
