import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { PlatformSetPassword } from "@/components/platform/sign-in";

export const metadata: Metadata = { title: "Choose your password", robots: { index: false, follow: false } };

export default function Page() {
  return (
    <FreshOnVisit>
      <PlatformSetPassword />
    </FreshOnVisit>
  );
}
