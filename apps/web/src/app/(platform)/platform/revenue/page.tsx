import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { RevenuePage } from "@/components/platform/revenue-page";

export const metadata: Metadata = { title: "Revenue" };

export default function Page() {
  return (
    <FreshOnVisit>
      <RevenuePage />
    </FreshOnVisit>
  );
}
