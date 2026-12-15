import { AppShell } from "@/components/layout/app-shell";
import { PLATFORM_NAV } from "@/components/layout/nav-items";

// The SaaS owner's (super admin) area. Kept in its own route group so it can
// get its own sign-in and access rules.
export default function PlatformLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <AppShell title="RMS Platform" navItems={PLATFORM_NAV}>
      {children}
    </AppShell>
  );
}
