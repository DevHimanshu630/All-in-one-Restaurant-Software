import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { PlatformSignIn } from "@/components/platform/sign-in";

export const metadata: Metadata = { title: "Platform sign in", robots: { index: false, follow: false } };

export default function Page() {
  return (
    <FreshOnVisit>
      <PlatformSignIn />
    </FreshOnVisit>
  );
}
