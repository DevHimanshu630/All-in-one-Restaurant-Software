"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form-alert";
import { PasswordField, TextField } from "@/components/ui/text-field";
import { readFormError, signup } from "@/lib/auth";
import {
  emailProblem,
  mobileProblem,
  nameProblem,
  PASSWORD_MIN_LENGTH,
  passwordProblem,
} from "@/lib/validation";
import { AuthShell } from "./auth-shell";
import { useRedirectIfSignedIn } from "./use-redirect-if-signed-in";

type Field = "restaurantName" | "name" | "email" | "mobile" | "password";

const EMPTY: Record<Field, string> = {
  restaurantName: "",
  name: "",
  email: "",
  mobile: "",
  password: "",
};

function validate(values: Record<Field, string>): Partial<Record<Field, string>> {
  const problems: Partial<Record<Field, string>> = {
    restaurantName: nameProblem(values.restaurantName, "your restaurant's name"),
    name: nameProblem(values.name, "your name"),
    email: emailProblem(values.email),
    mobile: values.mobile.trim() ? mobileProblem(values.mobile) : undefined,
    password: passwordProblem(values.password),
  };
  for (const key of Object.keys(problems) as Field[]) {
    if (!problems[key]) delete problems[key];
  }
  return problems;
}

export function SignupForm() {
  const router = useRouter();
  useRedirectIfSignedIn();

  const [values, setValues] = useState(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [alert, setAlert] = useState<{ message: string; requestId?: string }>();
  const [submitting, setSubmitting] = useState(false);

  const field = (name: Field) => ({
    name,
    value: values[name],
    error: errors[name],
    onChange: (e: { target: { value: string } }) => {
      setValues((v) => ({ ...v, [name]: e.target.value }));
      // Clear a field's error as soon as the person starts fixing it.
      if (errors[name]) setErrors((prev) => ({ ...prev, [name]: undefined }));
    },
  });

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const problems = validate(values);
    setErrors(problems);
    setAlert(undefined);
    if (Object.keys(problems).length > 0) return;

    setSubmitting(true);
    try {
      await signup({
        restaurantName: values.restaurantName,
        name: values.name,
        email: values.email,
        mobile: values.mobile.trim() || undefined,
        password: values.password,
      });
      // Straight into the setup wizard: restaurant details, first outlet, bills.
      router.replace("/setup");
    } catch (error) {
      const { fields, message, requestId } = readFormError(error);
      setErrors(fields);
      if (message) setAlert({ message, requestId });
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      title="Create your account"
      subtitle="Set up your restaurant in under a minute."
      footer={
        <>
          Already have an account?{" "}
          <Link href="/login" className="font-medium text-brand hover:text-brand-strong hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} noValidate className="space-y-5">
        {alert && <FormAlert {...alert} />}
        <TextField
          label="Restaurant name"
          autoComplete="organization"
          autoFocus
          {...field("restaurantName")}
        />
        <TextField label="Your name" autoComplete="name" {...field("name")} />
        <TextField
          label="Email"
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          {...field("email")}
        />
        <TextField
          label="Mobile number"
          optional
          prefix="+91"
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          {...field("mobile")}
        />
        <PasswordField
          label="Password"
          autoComplete="new-password"
          hint={`At least ${PASSWORD_MIN_LENGTH} characters.`}
          {...field("password")}
        />
        <Button type="submit" size="lg" loading={submitting} className="w-full">
          {submitting ? "Creating account" : "Create account"}
        </Button>
      </form>
    </AuthShell>
  );
}
