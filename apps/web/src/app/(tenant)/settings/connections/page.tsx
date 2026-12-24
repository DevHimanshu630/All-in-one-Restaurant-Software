import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { ConnectionsPage } from "@/components/integrations/connections-page";

export const metadata: Metadata = { title: "Connections" };

export default function Page() {
  return (
    <FreshOnVisit>
      <ConnectionsPage />
    </FreshOnVisit>
  );
}
