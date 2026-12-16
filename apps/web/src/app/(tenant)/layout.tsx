import { TenantShell } from "@/components/session/tenant-shell";

// Everything a restaurant's staff uses lives in this route group, and all of
// it requires a signed-in user.
export default function TenantLayout({ children }: { children: React.ReactNode }) {
  return <TenantShell>{children}</TenantShell>;
}
