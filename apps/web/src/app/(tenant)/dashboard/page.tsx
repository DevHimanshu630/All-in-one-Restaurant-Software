import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { RequirePermission } from "@/components/session/require-permission";
import { SetupReminder } from "@/components/setup/setup-reminder";
import { ApiHealthCard } from "@/components/system/api-health-card";

export const metadata: Metadata = { title: "Dashboard" };

export default function DashboardPage() {
  return (
    <RequirePermission permission="dashboard.view">
      <div className="mb-6">
        <PageHeader
          title="Dashboard"
          description="Sales and order figures will appear here once billing is built."
        />
      </div>
      <SetupReminder />
      <div className="grid gap-4 lg:grid-cols-2">
        <ApiHealthCard />
      </div>
    </RequirePermission>
  );
}
