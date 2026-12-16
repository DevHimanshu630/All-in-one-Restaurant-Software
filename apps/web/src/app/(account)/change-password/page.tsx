import type { Metadata } from "next";
import { ChangePasswordForm } from "@/components/auth/change-password-form";
import { FreshOnVisit } from "@/components/fresh-on-visit";

export const metadata: Metadata = { title: "Change password" };

export default function ChangePasswordPage() {
  return (
    <FreshOnVisit>
      <ChangePasswordForm />
    </FreshOnVisit>
  );
}
