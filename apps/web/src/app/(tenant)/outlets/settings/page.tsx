import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { OutletSettingsPage } from "@/components/outlets/outlet-settings";

export const metadata: Metadata = { title: "Outlet settings" };

export default function Page() {
  return (
    <FreshOnVisit>
      <OutletSettingsPage />
    </FreshOnVisit>
  );
}
