import type { Metadata } from "next";
import { ResetPasswordForm } from "@/components/auth/reset-password-form";
import { FreshOnVisit } from "@/components/fresh-on-visit";

export const metadata: Metadata = { title: "Choose a new password" };

export default function Page() {
  return (
    <FreshOnVisit>
      <ResetPasswordForm />
    </FreshOnVisit>
  );
}
