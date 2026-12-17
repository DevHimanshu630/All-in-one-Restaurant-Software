"use client";

import Link from "next/link";
import { CircleCheck, Info } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { RequirePermission } from "@/components/session/require-permission";
import { useSession } from "@/components/session/session-provider";
import { AddressFields } from "@/components/ui/address-fields";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form-alert";
import { ChoiceCards, FormSection } from "@/components/ui/form-section";
import { SaveBar } from "@/components/ui/save-bar";
import { Spinner } from "@/components/ui/spinner";
import { TextField } from "@/components/ui/text-field";
import { ApiError } from "@/lib/api-client";
import { readFormError } from "@/lib/auth";
import { type Address, addressProblems, EMPTY_ADDRESS, formatPhone, phoneProblem } from "@/lib/india";
import { getRestaurant, type Restaurant, updateRestaurant } from "@/lib/restaurant";
import { emailProblem, nameProblem } from "@/lib/validation";

interface Values extends Address {
  name: string;
  legalName: string;
  phone: string;
  email: string;
  pricesIncludeTax: "yes" | "no";
}

const toValues = (r: Restaurant): Values => ({
  name: r.name,
  legalName: r.legalName ?? "",
  phone: formatPhone(r.phone),
  email: r.email ?? "",
  addressLine1: r.addressLine1 ?? "",
  addressLine2: r.addressLine2 ?? "",
  area: r.area ?? "",
  city: r.city ?? "",
  state: r.state ?? "",
  pinCode: r.pinCode ?? "",
  pricesIncludeTax: r.pricesIncludeTax ? "yes" : "no",
});

const TAX_OPTIONS: { value: "yes" | "no"; label: string; description: string }[] = [
  { value: "no", label: "GST is added on top", description: "A ₹100 item is billed as ₹100 plus GST." },
  { value: "yes", label: "Menu prices already include GST", description: "A ₹100 item is billed as ₹100, and the GST inside it is shown on the bill." },
];

function validate(values: Values): Partial<Record<keyof Values, string>> {
  const problems: Partial<Record<keyof Values, string>> = {
    name: nameProblem(values.name, "the restaurant's name"),
    legalName: nameProblem(values.legalName, "the legal business name"),
    phone: phoneProblem(values.phone),
    email: values.email.trim() ? emailProblem(values.email) : undefined,
    ...addressProblems(values),
  };
  for (const key of Object.keys(problems) as (keyof Values)[]) if (!problems[key]) delete problems[key];
  return problems;
}

function ProfileForm() {
  const { refresh } = useSession();
  const [saved, setSaved] = useState<Restaurant>();
  const [values, setValues] = useState<Values>({ ...EMPTY_ADDRESS, name: "", legalName: "", phone: "", email: "", pricesIncludeTax: "no" });
  const [errors, setErrors] = useState<Partial<Record<keyof Values, string>>>({});
  const [alert, setAlert] = useState<{ message: string; requestId?: string }>();
  const [loadError, setLoadError] = useState<string>();
  const [reload, setReload] = useState(0);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    getRestaurant(controller.signal)
      .then((restaurant) => {
        setSaved(restaurant);
        setValues(toValues(restaurant));
        setLoadError(undefined);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setLoadError(error instanceof ApiError ? error.message : "Something went wrong.");
      });
    return () => controller.abort();
  }, [reload]);

  const set = (name: keyof Values, value: string) => {
    setValues((v) => ({ ...v, [name]: value }));
    setJustSaved(false);
    if (errors[name]) setErrors((e) => ({ ...e, [name]: undefined }));
    // The notice above the form describes the last attempt; it is stale once editing resumes.
    setAlert(undefined);
  };
  const field = (name: keyof Values) => ({
    name,
    value: values[name],
    error: errors[name],
    onChange: (e: { target: { value: string } }) => set(name, e.target.value),
  });

  const dirty = saved !== undefined && JSON.stringify(values) !== JSON.stringify(toValues(saved));

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const problems = validate(values);
    setErrors(problems);
    setAlert(undefined);
    if (Object.keys(problems).length > 0) {
      setAlert({ message: "Some fields need your attention. They are marked below." });
      return;
    }
    setSaving(true);
    try {
      const restaurant = await updateRestaurant({ ...values, pricesIncludeTax: values.pricesIncludeTax === "yes" });
      setSaved(restaurant);
      setValues(toValues(restaurant));
      setJustSaved(true);
      // The restaurant name is shown in the top bar.
      await refresh();
    } catch (error) {
      const { fields, message, requestId } = readFormError(error);
      setErrors(fields);
      setAlert({ message: message ?? "Some fields need your attention. They are marked below.", requestId });
    } finally {
      setSaving(false);
    }
  }

  if (loadError) {
    return (
      <div role="alert" className="rounded-card border border-line bg-surface p-8 text-center">
        <p className="font-medium text-ink">The profile could not be loaded</p>
        <p className="mt-1 text-sm text-muted">{loadError}</p>
        <Button variant="secondary" className="mt-4" onClick={() => setReload((n) => n + 1)}>
          Try again
        </Button>
      </div>
    );
  }
  if (!saved) return <Spinner label="Loading the profile" />;

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      {!saved.profileComplete && (
        <div className="flex gap-2.5 rounded-control border border-brand/25 bg-brand-soft p-3 text-sm text-ink">
          <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-brand" />
          <p>Complete your profile. These details are printed on bills and used in tax reports.</p>
        </div>
      )}
      {alert && <FormAlert {...alert} />}

      <FormSection title="Business details" description="The name customers know, and the registered name of the business as on its GST certificate.">
        <TextField label="Restaurant name" autoComplete="organization" {...field("name")} />
        <TextField label="Legal business name" autoComplete="off" {...field("legalName")} />
        <TextField label="Phone" type="tel" inputMode="tel" autoComplete="tel" hint="Mobile, or landline with area code." {...field("phone")} />
        <TextField label="Email" optional type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} {...field("email")} />
      </FormSection>

      <FormSection title="Registered address" description="The registered office of the business. Each outlet has its own address, set on the Outlets screen.">
        <AddressFields value={values} errors={errors} onChange={set} />
      </FormSection>

      <FormSection title="Menu prices and GST" description="How prices on your menu relate to GST. Tax rates themselves are set with the menu. Check with your accountant if unsure.">
        <ChoiceCards
          legend="Prices on the menu"
          name="pricesIncludeTax"
          options={TAX_OPTIONS}
          value={values.pricesIncludeTax}
          onChange={(v) => set("pricesIncludeTax", v)}
        />
      </FormSection>

      <section className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface p-5 lg:p-6">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-ink">Defaults for all outlets</h2>
          <p className="mt-1 text-sm text-muted">Order types, payment methods, bill text and service charge that every outlet starts from.</p>
        </div>
        <Link href="/settings/outlet-defaults" className="inline-flex h-10 shrink-0 items-center justify-center rounded-control border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-canvas">
          Open defaults
        </Link>
      </section>

      <SaveBar
        message={
          justSaved ? (
            <span className="flex items-center gap-1.5 text-success">
              <CircleCheck aria-hidden className="size-4" /> Saved
            </span>
          ) : dirty ? (
            "You have changes that are not saved."
          ) : undefined
        }
      >
        <Button variant="secondary" disabled={!dirty || saving} onClick={() => { setValues(toValues(saved)); setErrors({}); setAlert(undefined); }}>
          Discard changes
        </Button>
        <Button type="submit" loading={saving} disabled={!dirty}>
          {saving ? "Saving" : "Save changes"}
        </Button>
      </SaveBar>
    </form>
  );
}

export function RestaurantProfilePage() {
  return (
    <RequirePermission permission="restaurant.manage">
      <div className="mx-auto max-w-4xl">
        <div className="mb-6">
          <PageHeader title="Restaurant profile" description="Your business details. They appear on bills and reports." />
        </div>
        <ProfileForm />
      </div>
    </RequirePermission>
  );
}
