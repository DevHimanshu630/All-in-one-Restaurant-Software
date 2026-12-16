import type { Metadata } from "next";
import { ActivityPage } from "@/components/activity/activity-page";
import { FreshOnVisit } from "@/components/fresh-on-visit";

export const metadata: Metadata = { title: "Activity" };

export default function Page() {
  return (
    <FreshOnVisit>
      <ActivityPage />
    </FreshOnVisit>
  );
}
