import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { UsagePage } from "@/components/platform/usage-page";

export const metadata: Metadata = { title: "Usage" };

export default function Page() {
  return (
    <FreshOnVisit>
      <UsagePage />
    </FreshOnVisit>
  );
}
