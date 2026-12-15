import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ApiHealthCard } from "@/components/system/api-health-card";

export const metadata: Metadata = { title: "Platform overview" };

export default function PlatformOverviewPage() {
  return (
    <>
      <PageHeader
        title="Platform overview"
        description="Restaurants, subscriptions and platform health will appear here."
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <ApiHealthCard />
      </div>
    </>
  );
}
