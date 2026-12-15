import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ApiHealthCard } from "@/components/system/api-health-card";

export const metadata: Metadata = { title: "Dashboard" };

export default function DashboardPage() {
  return (
    <>
      <PageHeader
        title="Dashboard"
        description="Sales and order figures will appear here once billing is built."
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <ApiHealthCard />
      </div>
    </>
  );
}
