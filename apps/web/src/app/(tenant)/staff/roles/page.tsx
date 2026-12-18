import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { RolePermissionsPage } from "@/components/staff/role-permissions";

export const metadata: Metadata = { title: "Roles and permissions" };

export default function Page() {
  return (
    <FreshOnVisit>
      <RolePermissionsPage />
    </FreshOnVisit>
  );
}
