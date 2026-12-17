"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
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
import { can, readFormError } from "@/lib/auth";
import { type Address, addressProblems, EMPTY_ADDRESS, formatPhone, fssaiProblem, gstinProblem, phoneProblem, stateName } from "@/lib/india";
import { createOutlet, getOutlet, GST_TYPES, type GstType, listOutlets, type Outlet, suggestCode, updateOutlet } from "@/lib/outlets";
import { nameProblem } from "@/lib/validation";
import { OutletHeader, OutletNotFound, type OutletProblem, outletProblem } from "./outlet-tabs";

interface Values extends Address {
  name: string;
  code: string;
  phone: string;
  gstType: GstType | "";
  gstin: string;
  fssaiNumber: string;
  fssaiExpiry: string;
  businessDayStart: string;
}

const EMPTY: Values = { ...EMPTY_ADDRESS, name: "", code: "", phone: "", gstType: "", gstin: "", fssaiNumber: "", fssaiExpiry: "", businessDayStart: "00:00" };

const toValues = (o: Outlet): Values => ({
  name: o.name,
  code: o.code,
  phone: formatPhone(o.phone),
  addressLine1: o.addressLine1 ?? "",
  addressLine2: o.addressLine2 ?? "",
  area: o.area ?? "",
  city: o.city ?? "",
  state: o.state ?? "",
  pinCode: o.pinCode ?? "",
  gstType: o.gstType,
  gstin: o.gstin ?? "",
  fssaiNumber: o.fssaiNumber ?? "",
  fssaiExpiry: o.fssaiExpiry ?? "",
  businessDayStart: o.businessDayStart,
});

function validate(values: Values): Partial<Record<keyof Values, string>> {
  const problems: Partial<Record<keyof Values, string>> = {
    name: nameProblem(values.name, "the outlet's name"),
    code: /^[A-Za-z0-9]{2,10}$/.test(values.code.trim()) ? undefined : "Use 2 to 10 letters or digits, with no spaces.",
    phone: values.phone.trim() ? phoneProblem(values.phone) : undefined,
    ...addressProblems(values),
    gstType: values.gstType ? undefined : "Choose a GST type.",
    gstin: values.gstType && values.gstType !== "unregistered" ? gstinProblem(values.gstin, values.state || undefined) : undefined,
    fssaiNumber: values.fssaiNumber.trim() ? fssaiProblem(values.fssaiNumber) : undefined,
    businessDayStart: /^([01]\d|2[0-3]):[0-5]\d$/.test(values.businessDayStart) && values.businessDayStart <= "12:00" ? undefined : "Choose a time between midnight and noon.",
  };
  for (const key of Object.keys(problems) as (keyof Values)[]) if (!problems[key]) delete problems[key];
  return problems;
}

type Phase = "loading" | "ready" | OutletProblem;

function Form() {
  const router = useRouter();
  const { session } = useSession();
  // The code and GST details are the outlet's identity on bills and tax returns: the owner's to set.
  const owner = can(session, "business.manage");
  const [id, setId] = useState<string>();
  const [phase, setPhase] = useState<Phase>("loading");
  const [original, setOriginal] = useState<Values>(EMPTY);
  const [values, setValues] = useState<Values>(EMPTY);
  const [codeTouched, setCodeTouched] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<keyof Values, string>>>({});
  const [alert, setAlert] = useState<{ message: string; requestId?: string }>();
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const outletId = new URLSearchParams(window.location.search).get("id") ?? undefined;
    const controller = new AbortController();
    const load = outletId
      ? getOutlet(outletId, controller.signal).then((outlet) => {
          setId(outletId);
          setOriginal(toValues(outlet));
          setValues(toValues(outlet));
          setCodeTouched(true);
        })
      : // A new outlet starts with the GST details of the first one, which most branches share.
        listOutlets({ page: 1, pageSize: 1, sort: "createdAt:asc" }, controller.signal).then((page) => {
          const first = page.data[0];
          const start = first ? { ...EMPTY, gstType: first.gstType, gstin: first.gstin ?? "", businessDayStart: first.businessDayStart } : EMPTY;
          setOriginal(start);
          setValues(start);
        });
    load
      .then(() => setPhase("ready"))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setPhase(outletProblem(error));
      });
    return () => controller.abort();
  }, []);

  const set = (name: keyof Values, value: string) => {
    setValues((v) => {
      const next = { ...v, [name]: value };
      // Suggest a code from the name until the person types their own.
      if (name === "name" && !id && !codeTouched) next.code = suggestCode(value);
      return next;
    });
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

  const dirty = JSON.stringify(values) !== JSON.stringify(original);
  const registered = values.gstType !== "" && values.gstType !== "unregistered";
  const gstinState = values.gstin.trim().length >= 2 ? stateName(values.gstin.trim().slice(0, 2)) : undefined;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const problems = validate(values);
    setErrors(problems);
    setAlert(undefined);
    if (Object.keys(problems).length > 0 || !values.gstType) {
      setAlert({ message: "Some fields need your attention. They are marked below." });
      return;
    }
    setSaving(true);
    const { code, gstType, gstin, ...rest } = values;
    const full = { ...rest, code, gstType: gstType as GstType, gstin: registered ? gstin : "" };
    try {
      // A manager's save leaves out what only an owner may change.
      if (id) await updateOutlet(id, owner ? full : rest);
      else await createOutlet(full);
      router.push("/outlets");
    } catch (error) {
      const { fields, message, requestId } = readFormError(error);
      setErrors(fields);
      setAlert({ message: message ?? "Some fields need your attention. They are marked below.", requestId });
      setSaving(false);
    }
  }

  if (phase === "loading") return <Spinner label="Loading" />;
  if (phase !== "ready") return <OutletNotFound problem={phase} />;
  if (!id && !owner) {
    return (
      <div role="alert" className="rounded-card border border-line bg-surface p-8 text-center">
        <p className="font-medium text-ink">Only an owner can add an outlet</p>
        <p className="mt-1 text-sm text-muted">Ask the restaurant owner to add it and assign you to it.</p>
        <Link href="/outlets" className="mt-4 inline-flex h-10 items-center rounded-control border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-canvas">
          Back to outlets
        </Link>
      </div>
    );
  }

  return (
    <>
      {id ? (
        <OutletHeader outlet={{ id, name: original.name }} tab="details" description="Changes apply to new bills. Bills already issued keep their details." />
      ) : (
        <div className="mb-6">
          <Link href="/outlets" className="text-sm font-medium text-brand hover:text-brand-strong hover:underline">
            ← Outlets
          </Link>
          <div className="mt-2">
            <PageHeader title="Add outlet" description="A branch of your restaurant, with its own address and tax details. You can set its opening hours and settings after adding it." />
          </div>
        </div>
      )}

      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {alert && <FormAlert {...alert} />}

        <FormSection title="Basics" description="The name staff choose from, and a short code that appears on bills and reports.">
          <TextField label="Outlet name" autoComplete="off" autoFocus={!id} {...field("name")} />
          <TextField
            label="Short code"
            autoComplete="off"
            autoCapitalize="characters"
            maxLength={10}
            disabled={!owner}
            hint={owner ? "2 to 10 letters or digits, for example BAN." : "Only an owner can change the code."}
            {...field("code")}
            onChange={(e) => {
              setCodeTouched(true);
              set("code", e.target.value.toUpperCase());
            }}
          />
          <TextField label="Phone" optional type="tel" inputMode="tel" autoComplete="off" hint="Mobile, or landline with area code." {...field("phone")} />
        </FormSection>

        <FormSection title="Address" description="Where this outlet is. It is printed on its bills, and its state decides which GST applies.">
          <AddressFields value={values} errors={errors} onChange={set} />
        </FormSection>

        <FormSection title="GST" description="Branches in different states have different GST numbers, so each outlet has its own. Check with your accountant if unsure.">
          {owner ? (
            <>
          <ChoiceCards legend="GST registration" name="gstType" options={GST_TYPES} value={values.gstType} onChange={(v) => set("gstType", v)} error={errors.gstType} />
          {registered && (
            <TextField
              label="GSTIN"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={15}
              className="sm:col-span-2"
              hint={gstinState ? `Issued in ${gstinState}.` : "15 characters. It must be issued in the state of the address above."}
              {...field("gstin")}
              onChange={(e) => set("gstin", e.target.value.toUpperCase())}
            />
          )}
            </>
          ) : (
            <dl className="space-y-2 rounded-control bg-canvas p-3 text-sm ring-1 ring-line sm:col-span-2">
              <div className="flex justify-between gap-3">
                <dt className="text-muted">GST registration</dt>
                <dd className="text-right text-ink">{GST_TYPES.find((t) => t.value === values.gstType)?.label ?? "Not set"}</dd>
              </div>
              {values.gstin && (
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">GSTIN</dt>
                  <dd className="text-right font-mono text-ink">{values.gstin}</dd>
                </div>
              )}
              <p className="border-t border-line pt-2 text-muted">Only an owner can change GST details.</p>
            </dl>
          )}
        </FormSection>

        <FormSection title="Food licence" description="The FSSAI licence number must be shown on bills and menus. You can add it later.">
          <TextField label="FSSAI licence number" optional inputMode="numeric" autoComplete="off" maxLength={14} hint="14 digits." {...field("fssaiNumber")} />
          <TextField label="Licence valid until" optional type="date" {...field("fssaiExpiry")} />
        </FormSection>

        <FormSection
          title="Business day"
          description="When a new day of sales starts. If you serve past midnight, choose a time after you close, so late bills are counted with the evening before."
        >
          <TextField
            label="A new business day starts at"
            type="time"
            max="12:00"
            hint={values.businessDayStart === "00:00" ? "Midnight. Sales are counted by calendar date." : "Bills before this time count for the day before."}
            {...field("businessDayStart")}
          />
          <dl className="space-y-2 self-start rounded-control bg-canvas p-3 text-sm ring-1 ring-line">
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Timezone</dt>
              <dd className="text-right text-ink">India Standard Time</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Currency</dt>
              <dd className="text-right text-ink">Indian rupee (₹)</dd>
            </div>
          </dl>
        </FormSection>

        <SaveBar message={dirty ? "You have changes that are not saved." : undefined}>
          <Link href="/outlets" className="inline-flex h-10 items-center justify-center rounded-control border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-canvas">
            Cancel
          </Link>
          <Button type="submit" loading={saving} disabled={Boolean(id) && !dirty}>
            {saving ? "Saving" : id ? "Save changes" : "Add outlet"}
          </Button>
        </SaveBar>
      </form>
    </>
  );
}

export function OutletFormPage() {
  return (
    <RequirePermission permission="restaurant.manage">
      <div className="mx-auto max-w-4xl">
        <Form />
      </div>
    </RequirePermission>
  );
}
