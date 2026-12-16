import type { Metadata } from "next";
import { LoginForm } from "@/components/auth/login-form";
import { FreshOnVisit } from "@/components/fresh-on-visit";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    <FreshOnVisit>
      <LoginForm />
    </FreshOnVisit>
  );
}
