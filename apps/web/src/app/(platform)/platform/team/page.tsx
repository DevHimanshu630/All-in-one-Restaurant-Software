import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { TeamPage } from "@/components/platform/team-page";

export const metadata: Metadata = { title: "Platform team" };

export default function Page() {
  return (
    <FreshOnVisit>
      <TeamPage />
    </FreshOnVisit>
  );
}
