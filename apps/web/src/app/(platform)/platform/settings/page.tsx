import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { SettingsPage } from "@/components/platform/settings-page";

export const metadata: Metadata = { title: "Platform settings" };

export default function Page() {
  return (
    <FreshOnVisit>
      <SettingsPage />
    </FreshOnVisit>
  );
}
