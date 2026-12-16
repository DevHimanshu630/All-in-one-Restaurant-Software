import type { Metadata } from "next";
import { StaffPage } from "@/components/staff/staff-page";
import { FreshOnVisit } from "@/components/fresh-on-visit";

export const metadata: Metadata = { title: "Staff" };

export default function Page() {
  return (
    <FreshOnVisit>
      <StaffPage />
    </FreshOnVisit>
  );
}
