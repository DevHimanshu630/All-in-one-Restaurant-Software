import type { Metadata } from "next";
import { ForgotPasswordForm } from "@/components/auth/forgot-password-form";
import { FreshOnVisit } from "@/components/fresh-on-visit";

export const metadata: Metadata = { title: "Forgot password" };

export default function Page() {
  return (
    <FreshOnVisit>
      <ForgotPasswordForm />
    </FreshOnVisit>
  );
}
