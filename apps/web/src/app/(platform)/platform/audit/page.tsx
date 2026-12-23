import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { AuditPage } from "@/components/platform/audit-page";

export const metadata: Metadata = { title: "Audit log" };

export default function Page() {
  return (
    <FreshOnVisit>
      <AuditPage />
    </FreshOnVisit>
  );
}
