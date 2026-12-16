import type { Metadata } from "next";
import { SignupForm } from "@/components/auth/signup-form";
import { FreshOnVisit } from "@/components/fresh-on-visit";

export const metadata: Metadata = { title: "Create your account" };

export default function SignupPage() {
  return (
    <FreshOnVisit>
      <SignupForm />
    </FreshOnVisit>
  );
}
