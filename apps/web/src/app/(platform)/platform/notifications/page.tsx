import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { AnnouncementsPage } from "@/components/platform/announcements-page";

export const metadata: Metadata = { title: "Notifications" };

export default function Page() {
  return (
    <FreshOnVisit>
      <AnnouncementsPage />
    </FreshOnVisit>
  );
}
