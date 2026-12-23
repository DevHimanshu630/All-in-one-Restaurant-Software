import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { HealthPage } from "@/components/platform/health-page";

export const metadata: Metadata = { title: "Health" };

export default function Page() {
  return (
    <FreshOnVisit>
      <HealthPage />
    </FreshOnVisit>
  );
}
