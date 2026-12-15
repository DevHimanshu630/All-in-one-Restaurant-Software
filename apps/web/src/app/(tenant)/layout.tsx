import { AppShell } from "@/components/layout/app-shell";
import { TENANT_NAV } from "@/components/layout/nav-items";

// Everything a restaurant's staff uses lives in this route group.
export default function TenantLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppShell title="RMS" navItems={TENANT_NAV}>
      {children}
    </AppShell>
  );
}
