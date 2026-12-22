import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { RequestsPage } from "@/components/purchasing/requests-page";

export const metadata: Metadata = { title: "Purchase requests" };

export default function Page() {
  return (
    <FreshOnVisit>
      <RequestsPage />
    </FreshOnVisit>
  );
}
