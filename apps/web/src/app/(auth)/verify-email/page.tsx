import type { Metadata } from "next";
import { VerifyEmail } from "@/components/auth/verify-email";
import { FreshOnVisit } from "@/components/fresh-on-visit";

export const metadata: Metadata = { title: "Confirm your email" };

export default function Page() {
  return (
    <FreshOnVisit>
      <VerifyEmail />
    </FreshOnVisit>
  );
}
