import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { SetupWizard } from "@/components/setup/setup-wizard";

export const metadata: Metadata = { title: "Set up your restaurant" };

export default function SetupPage() {
  return (
    <FreshOnVisit>
      <SetupWizard />
    </FreshOnVisit>
  );
}
