import type { Metadata } from "next";
import { Suspense } from "react";
import { PlatformShell } from "@/components/platform/platform-shell";

// Never for search engines, wherever it is deployed.
export const metadata: Metadata = { robots: { index: false, follow: false } };

// The platform administrator ("super admin") area. It has its own sign-in,
// its own cookie and its own menu; a restaurant account cannot enter it.
export default function PlatformLayout({ children }: { children: React.ReactNode }) {
  // The shell reads the address (to know which page is open), which Next wants inside Suspense.
  return (
    <Suspense>
      <PlatformShell>{children}</PlatformShell>
    </Suspense>
  );
}
