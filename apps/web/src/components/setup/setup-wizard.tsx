"use client";

import { ArrowLeft, Check, CircleCheck, Clock, SlidersHorizontal, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { useSession } from "@/components/session/session-provider";
import { AddressFields } from "@/components/ui/address-fields";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form-alert";
import { ChoiceCards } from "@/components/ui/form-section";
import { Spinner } from "@/components/ui/spinner";
import { TextField } from "@/components/ui/text-field";
import { can, readFormError } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { type Address, addressProblems, EMPTY_ADDRESS, formatPhone, fssaiProblem, gstinProblem, phoneProblem, stateName } from "@/lib/india";
import { GST_TYPES, type GstType, listOutlets, type Outlet, updateOutlet } from "@/lib/outlets";
import { completeOnboarding, finishOnboardingStep, getOnboarding, getRestaurant, type Restaurant, updateRestaurant } from "@/lib/restaurant";
import { emailProblem, nameProblem } from "@/lib/validation";

const STEPS = ["Restaurant", "First outlet", "Bills and timings"] as const;

const ADDRESS_KEYS = ["addressLine1", "addressLine2", "area", "city", "state", "pinCode"] as const;
const pickAddress = (source: { [K in keyof Address]: string | null }): Address =>
  Object.fromEntries(ADDRESS_KEYS.map((key) => [key, source[key] ?? ""])) as unknown as Address;

type Errors<T> = Partial<Record<keyof T, string>>;
const clean = <T,>(problems: Errors<T>): Errors<T> => {
  for (const key of Object.keys(problems) as (keyof T)[]) if (!problems[key]) delete problems[key];
  return problems;
};

/** The numbered steps at the top, with the finished ones ticked. */
function Stepper({ current }: { current: number }) {
  return (
    <ol className="flex items-center gap-2" aria-label="Setup steps">
      {STEPS.map((label, index) => {
        const done = index < current;
        const active = index === current;
        return (
          <li key={label} aria-current={active ? "step" : undefined} className={cn("flex min-w-0 items-center gap-2", active ? "flex-[3] sm:flex-1" : "flex-1")}>
            <span
              className={cn(
                "flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                done ? "bg-brand text-on-brand" : active ? "bg-brand-soft text-brand-strong ring-2 ring-brand" : "bg-canvas text-muted ring-1 ring-line",
              )}
            >
              {done ? <Check aria-hidden className="size-4" /> : index + 1}
            </span>
            <span className={cn("truncate text-sm", active ? "font-semibold text-ink" : "text-muted", !active && "hidden sm:block")}>
              {label}
              {done && <span className="sr-only"> (done)</span>}
            </span>
            {index < STEPS.length - 1 && <span aria-hidden className={cn("h-px min-w-4 flex-1", done ? "bg-brand" : "bg-line")} />}
          </li>
        );
      })}
    </ol>
  );
}

/** The frame of one step: heading, fields, and Back / Continue. */
function StepForm({
  title,
  text,
  alert,
  saving,
  submitLabel,
  onBack,
  onSubmit,
  children,
}: {
  title: string;
  text: string;
  alert?: { message: string; requestId?: string };
  saving: boolean;
  submitLabel: string;
  onBack?: () => void;
  onSubmit: () => void;
  children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  // Each step starts at its heading, for screen readers and so the top is in view.
  useEffect(() => {
    heading.current?.focus();
    window.scrollTo({ top: 0 });
  }, []);
  return (
    <form
      noValidate
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        onSubmit();
      }}
      className="rounded-card border border-line bg-surface p-5 sm:p-7"
    >
      <h1 ref={heading} tabIndex={-1} className="text-xl font-semibold text-ink outline-none">
        {title}
      </h1>
      <p className="mt-1 text-sm leading-relaxed text-muted">{text}</p>
      {alert && (
        <div className="mt-4">
          <FormAlert {...alert} />
        </div>
      )}
      <div className="mt-5 grid gap-4 sm:grid-cols-2">{children}</div>
      <div className="mt-7 flex flex-col-reverse gap-2 border-t border-line pt-5 sm:flex-row sm:items-center sm:justify-between">
        {onBack ? (
          <Button variant="ghost" onClick={onBack} disabled={saving}>
            <ArrowLeft aria-hidden className="size-4" />
            Back
          </Button>
        ) : (
          <span />
        )}
        <Button type="submit" size="lg" loading={saving}>
          {saving ? "Saving" : submitLabel}
        </Button>
      </div>
    </form>
  );
}

const ATTENTION = { message: "Some fields need your attention. They are marked below." };

// --- Step 1 ------------------------------------------------------------------

interface RestaurantValues extends Address {
  name: string;
  legalName: string;
  phone: string;
  email: string;
}

function RestaurantStep({ restaurant, onDone }: { restaurant: Restaurant; onDone: (restaurant: Restaurant) => void }) {
  const [values, setValues] = useState<RestaurantValues>({
    ...pickAddress(restaurant),
    name: restaurant.name,
    legalName: restaurant.legalName ?? "",
    phone: formatPhone(restaurant.phone),
    email: restaurant.email ?? "",
  });
  const [errors, setErrors] = useState<Errors<RestaurantValues>>({});
  const [alert, setAlert] = useState<{ message: string; requestId?: string }>();
  const [saving, setSaving] = useState(false);

  const set = (name: keyof RestaurantValues, value: string) => {
    setValues((v) => ({ ...v, [name]: value }));
    setErrors((e) => ({ ...e, [name]: undefined }));
    setAlert(undefined);
  };
  const field = (name: keyof RestaurantValues) => ({ name, value: values[name], error: errors[name], onChange: (e: { target: { value: string } }) => set(name, e.target.value) });

  async function submit() {
    const problems = clean<RestaurantValues>({
      name: nameProblem(values.name, "the restaurant's name"),
      legalName: nameProblem(values.legalName, "the legal business name"),
      phone: phoneProblem(values.phone),
      email: values.email.trim() ? emailProblem(values.email) : undefined,
      ...addressProblems(values),
    });
    setErrors(problems);
    if (Object.keys(problems).length > 0) return setAlert(ATTENTION);
    setSaving(true);
    try {
      const saved = await updateRestaurant(values);
      await finishOnboardingStep(1);
      onDone(saved);
    } catch (error) {
      const { fields, message, requestId } = readFormError(error);
      setErrors(fields as Errors<RestaurantValues>);
      setAlert({ message: message ?? ATTENTION.message, requestId });
      setSaving(false);
    }
  }

  return (
    <StepForm title="Tell us about your restaurant" text="These details are printed on your bills and used in tax reports. You can change them later in Settings." alert={alert} saving={saving} submitLabel="Save and continue" onSubmit={() => void submit()}>
      <TextField label="Restaurant name" autoComplete="organization" hint="The name your customers know." {...field("name")} />
      <TextField label="Legal business name" autoComplete="off" hint="As on your GST certificate or PAN." {...field("legalName")} />
      <TextField label="Phone" type="tel" inputMode="tel" autoComplete="tel" hint="Mobile, or landline with area code." {...field("phone")} />
      <TextField label="Email" optional type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} {...field("email")} />
      <p className="mt-2 text-sm font-semibold text-ink sm:col-span-2">Registered address</p>
      <AddressFields value={values} errors={errors} onChange={set} />
    </StepForm>
  );
}

// --- Step 2 ------------------------------------------------------------------

interface OutletValues extends Address {
  name: string;
  phone: string;
  sameAddress: "yes" | "no";
  gstType: GstType | "";
  gstin: string;
  fssaiNumber: string;
}

function OutletStep({ restaurant, outlet, firstTime, onBack, onDone }: { restaurant: Restaurant; outlet: Outlet; firstTime: boolean; onBack: () => void; onDone: (outlet: Outlet) => void }) {
  const restaurantAddress = pickAddress(restaurant);
  const outletAddress = pickAddress(outlet);
  const hasOwnAddress = Boolean(outlet.addressLine1) && JSON.stringify(outletAddress) !== JSON.stringify(restaurantAddress);
  const [values, setValues] = useState<OutletValues>({
    ...(hasOwnAddress ? outletAddress : EMPTY_ADDRESS),
    name: outlet.name,
    phone: formatPhone(outlet.phone ?? restaurant.phone),
    sameAddress: hasOwnAddress ? "no" : "yes",
    // GST is a real choice, so nothing is chosen for the owner the first time.
    gstType: firstTime ? "" : outlet.gstType,
    gstin: outlet.gstin ?? "",
    fssaiNumber: outlet.fssaiNumber ?? "",
  });
  const [errors, setErrors] = useState<Errors<OutletValues>>({});
  const [alert, setAlert] = useState<{ message: string; requestId?: string }>();
  const [saving, setSaving] = useState(false);

  const set = (name: keyof OutletValues, value: string) => {
    setValues((v) => ({ ...v, [name]: value }));
    setErrors((e) => ({ ...e, [name]: undefined }));
    setAlert(undefined);
  };
  const field = (name: keyof OutletValues) => ({ name, value: values[name], error: errors[name], onChange: (e: { target: { value: string } }) => set(name, e.target.value) });

  const address: Address = values.sameAddress === "yes" ? restaurantAddress : pickAddress(values);
  const registered = values.gstType !== "" && values.gstType !== "unregistered";
  const gstinState = values.gstin.trim().length >= 2 ? stateName(values.gstin.trim().slice(0, 2)) : undefined;

  async function submit() {
    const problems = clean<OutletValues>({
      name: nameProblem(values.name, "the outlet's name"),
      phone: values.phone.trim() ? phoneProblem(values.phone) : undefined,
      ...(values.sameAddress === "no" ? addressProblems(address) : {}),
      gstType: values.gstType ? undefined : "Choose one.",
      gstin: registered ? gstinProblem(values.gstin, address.state || undefined) : undefined,
      fssaiNumber: values.fssaiNumber.trim() ? fssaiProblem(values.fssaiNumber) : undefined,
    });
    setErrors(problems);
    if (Object.keys(problems).length > 0 || !values.gstType) return setAlert(ATTENTION);
    setSaving(true);
    try {
      const saved = await updateOutlet(outlet.id, { ...address, name: values.name, phone: values.phone, gstType: values.gstType, gstin: registered ? values.gstin : "", fssaiNumber: values.fssaiNumber });
      await finishOnboardingStep(2);
      onDone(saved);
    } catch (error) {
      const { fields, message, requestId } = readFormError(error);
      setErrors(fields as Errors<OutletValues>);
      setAlert({ message: message ?? ATTENTION.message, requestId });
      setSaving(false);
    }
  }

  return (
    <StepForm
      title="Set up your first outlet"
      text="An outlet is one location where you serve customers. If you have more branches, you can add them later on the Outlets screen."
      alert={alert}
      saving={saving}
      submitLabel="Save and continue"
      onBack={onBack}
      onSubmit={() => void submit()}
    >
      <TextField label="Outlet name" autoComplete="off" hint="For one location, the restaurant's name is fine." {...field("name")} />
      <TextField label="Outlet phone" optional type="tel" inputMode="tel" autoComplete="off" {...field("phone")} />
      <ChoiceCards
        legend="Where is this outlet?"
        name="sameAddress"
        value={values.sameAddress}
        onChange={(v) => set("sameAddress", v)}
        options={[
          { value: "yes", label: "At the registered address", description: [restaurant.addressLine1, restaurant.city, stateName(restaurant.state)].filter(Boolean).join(", ") },
          { value: "no", label: "At a different address", description: "For example, the office is registered elsewhere." },
        ]}
      />
      {values.sameAddress === "no" && <AddressFields value={values} errors={errors} onChange={set} />}
      <ChoiceCards legend="GST registration" name="gstType" options={GST_TYPES} value={values.gstType} onChange={(v) => set("gstType", v)} error={errors.gstType} />
      {registered && (
        <TextField
          label="GSTIN"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={15}
          className="sm:col-span-2"
          hint={gstinState ? `Issued in ${gstinState}.` : "15 characters, as on your GST certificate."}
          {...field("gstin")}
          onChange={(e) => set("gstin", e.target.value.toUpperCase())}
        />
      )}
      <TextField label="FSSAI licence number" optional inputMode="numeric" autoComplete="off" maxLength={14} className="sm:col-span-2" hint="14 digits. It is printed on bills. You can add it later." {...field("fssaiNumber")} />
    </StepForm>
  );
}

// --- Step 3 ------------------------------------------------------------------

function BillsStep({ restaurant, outlet, firstTime, onBack, onDone }: { restaurant: Restaurant; outlet: Outlet; firstTime: boolean; onBack: () => void; onDone: () => void }) {
  const [pricesIncludeTax, setPricesIncludeTax] = useState<"yes" | "no" | "">(firstTime ? "" : restaurant.pricesIncludeTax ? "yes" : "no");
  const [late, setLate] = useState<"yes" | "no">(outlet.businessDayStart === "00:00" ? "no" : "yes");
  const [dayStart, setDayStart] = useState(outlet.businessDayStart === "00:00" ? "04:00" : outlet.businessDayStart);
  const [errors, setErrors] = useState<{ pricesIncludeTax?: string; businessDayStart?: string }>({});
  const [alert, setAlert] = useState<{ message: string; requestId?: string }>();
  const [saving, setSaving] = useState(false);

  async function submit() {
    const problems = {
      pricesIncludeTax: pricesIncludeTax ? undefined : "Choose one.",
      businessDayStart: late === "no" || (/^([01]\d|2[0-3]):[0-5]\d$/.test(dayStart) && dayStart <= "12:00" && dayStart !== "00:00") ? undefined : "Choose a time after midnight and before noon.",
    };
    setErrors(problems);
    setAlert(undefined);
    if (problems.pricesIncludeTax || problems.businessDayStart) return setAlert(ATTENTION);
    setSaving(true);
    try {
      await updateRestaurant({ pricesIncludeTax: pricesIncludeTax === "yes" });
      await updateOutlet(outlet.id, { businessDayStart: late === "yes" ? dayStart : "00:00" });
      await completeOnboarding();
      onDone();
    } catch (error) {
      const { fields, message, requestId } = readFormError(error);
      setErrors(fields);
      setAlert({ message: message ?? ATTENTION.message, requestId });
      setSaving(false);
    }
  }

  return (
    <StepForm
      title="How you bill, and when your day ends"
      text="Two choices that decide how bills and daily sales are worked out. Ask your accountant if you are unsure; both can be changed later."
      alert={alert}
      saving={saving}
      submitLabel="Finish setup"
      onBack={onBack}
      onSubmit={() => void submit()}
    >
      <ChoiceCards
        legend="Prices on your menu"
        name="pricesIncludeTax"
        value={pricesIncludeTax}
        onChange={(v) => {
          setPricesIncludeTax(v);
          setErrors((e) => ({ ...e, pricesIncludeTax: undefined }));
          setAlert(undefined);
        }}
        error={errors.pricesIncludeTax}
        options={[
          { value: "no", label: "GST is added on top", description: "A ₹100 item is billed as ₹100 plus GST." },
          { value: "yes", label: "Menu prices already include GST", description: "A ₹100 item is billed as ₹100, and the GST inside it is shown on the bill." },
        ]}
      />
      <ChoiceCards
        legend="Do you serve customers after midnight?"
        name="late"
        value={late}
        onChange={(v) => {
          setLate(v);
          setErrors((e) => ({ ...e, businessDayStart: undefined }));
          setAlert(undefined);
        }}
        options={[
          { value: "no", label: "No, we close before midnight", description: "Each day's sales are counted by calendar date." },
          { value: "yes", label: "Yes, we stay open past midnight", description: "Bills after midnight are counted with the evening before." },
        ]}
      />
      {late === "yes" && (
        <TextField
          label="A new business day starts at"
          name="businessDayStart"
          type="time"
          max="12:00"
          hint="Choose a time after you close, for example 4:00 am."
          value={dayStart}
          onChange={(e) => {
            setDayStart(e.target.value);
            setErrors((v) => ({ ...v, businessDayStart: undefined }));
          }}
          error={errors.businessDayStart}
        />
      )}
    </StepForm>
  );
}

// --- Done --------------------------------------------------------------------

function Done({ restaurantName, outletId }: { restaurantName: string; outletId: string }) {
  const next = [
    { icon: Clock, title: "Set your opening hours", text: "So staff see when the outlet is open.", href: `/outlets/hours?id=${outletId}` },
    { icon: Users, title: "Add your staff", text: "Give managers, cashiers and waiters their own sign-in.", href: "/staff" },
    { icon: SlidersHorizontal, title: "Check outlet settings", text: "Order types, payment methods and bill text.", href: `/outlets/settings?id=${outletId}` },
  ];
  return (
    <div className="rounded-card border border-line bg-surface p-6 text-center sm:p-9">
      <span className="mx-auto flex size-14 items-center justify-center rounded-full bg-success-soft text-success">
        <CircleCheck aria-hidden className="size-7" />
      </span>
      <h1 className="mt-4 text-xl font-semibold text-ink">{restaurantName} is set up</h1>
      <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-muted">Your restaurant details, first outlet and billing choices are saved. Here is what most owners do next.</p>
      <ul className="mt-6 space-y-2 text-left">
        {next.map(({ icon: Icon, title, text, href }) => (
          <li key={title}>
            <Link href={href} className="flex items-center gap-3.5 rounded-control border border-line p-3.5 hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-control bg-brand-soft text-brand-strong">
                <Icon aria-hidden className="size-5" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium text-ink">{title}</span>
                <span className="block text-sm text-muted">{text}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <Link href="/dashboard" className="mt-6 inline-flex h-11 w-full items-center justify-center rounded-control bg-brand px-5 text-[15px] font-medium text-on-brand hover:bg-brand-strong sm:w-auto">
        Go to the dashboard
      </Link>
    </div>
  );
}

// --- The wizard ----------------------------------------------------------------

interface Loaded {
  restaurant: Restaurant;
  outlet: Outlet;
  /** Steps finished before this visit. */
  finished: number;
}

export function SetupWizard() {
  const router = useRouter();
  const { session, refresh } = useSession();
  const allowed = can(session, "restaurant.manage");
  const [data, setData] = useState<Loaded>();
  const [failed, setFailed] = useState(false);
  /** 0 to 2 are the steps; 3 is the finished screen. */
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (!allowed) {
      router.replace(can(session, "dashboard.view") ? "/dashboard" : "/welcome");
      return;
    }
    const controller = new AbortController();
    Promise.all([getRestaurant(controller.signal), getOnboarding(controller.signal), listOutlets({ page: 1, pageSize: 1, sort: "createdAt:asc" }, controller.signal)])
      .then(([restaurant, onboarding, outlets]) => {
        const outlet = outlets.data[0];
        if (!outlet) throw new Error("No outlet");
        setData({ restaurant, outlet, finished: onboarding.step });
        // Continue after the last finished step.
        setStep(onboarding.completed ? 3 : Math.min(onboarding.step, STEPS.length - 1));
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
    // Loaded once per visit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="min-h-screen bg-canvas">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex h-14 max-w-2xl items-center justify-between gap-3 px-4">
          <span className="flex items-center gap-2.5">
            <span className="flex size-8 items-center justify-center rounded-control bg-sidebar-active text-sm font-bold text-white">R</span>
            <span className="text-base font-semibold tracking-tight text-ink">RMS</span>
          </span>
          {step < 3 && (
            <Link href="/dashboard" className="rounded text-sm font-medium text-muted hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-brand">
              Finish later
            </Link>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-4 py-6 sm:py-10">
        {failed ? (
          <div role="alert" className="rounded-card border border-line bg-surface p-8 text-center">
            <p className="font-medium text-ink">Setup could not be loaded</p>
            <p className="mt-1 text-sm text-muted">Something went wrong. Please reload the page.</p>
          </div>
        ) : !data ? (
          <Spinner label="Loading" />
        ) : step === 3 ? (
          <Done restaurantName={data.restaurant.name} outletId={data.outlet.id} />
        ) : (
          <>
            <p className="mb-3 text-sm text-muted">
              Step {step + 1} of {STEPS.length} · Your progress is saved after each step.
            </p>
            <div className="mb-6">
              <Stepper current={step} />
            </div>
            {step === 0 && (
              <RestaurantStep
                key="restaurant"
                restaurant={data.restaurant}
                onDone={(restaurant) => {
                  setData({ ...data, restaurant, finished: Math.max(data.finished, 1) });
                  setStep(1);
                  // The restaurant name is shown wherever the session is.
                  void refresh();
                }}
              />
            )}
            {step === 1 && (
              <OutletStep
                key="outlet"
                restaurant={data.restaurant}
                outlet={data.outlet}
                firstTime={data.finished < 2}
                onBack={() => setStep(0)}
                onDone={(outlet) => {
                  setData({ ...data, outlet, finished: Math.max(data.finished, 2) });
                  setStep(2);
                }}
              />
            )}
            {step === 2 && (
              <BillsStep
                key="bills"
                restaurant={data.restaurant}
                outlet={data.outlet}
                firstTime={data.finished < 3}
                onBack={() => setStep(1)}
                onDone={() => {
                  setStep(3);
                  void refresh();
                }}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}
