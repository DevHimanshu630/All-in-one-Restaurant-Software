"use client";

import Link from "next/link";
import { type FormEvent, useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { RequirePermission } from "@/components/session/require-permission";
import { useSession } from "@/components/session/session-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form-alert";
import { CheckCards, ChoiceCards, FormSection } from "@/components/ui/form-section";
import { SaveBar } from "@/components/ui/save-bar";
import { Spinner } from "@/components/ui/spinner";
import { TextField } from "@/components/ui/text-field";
import { parseRupees, rupeesInput } from "@/lib/money";
import { can, readFormError } from "@/lib/auth";
import {
  billPrefixProblem,
  getOutletDefaults,
  getOutletSettings,
  ORDER_TYPES,
  type OrderType,
  type OutletSettings,
  PAYMENT_METHODS,
  type PaymentMethod,
  ROUNDING,
  type Rounding,
  serviceChargeProblem,
  type SettingKey,
  type SettingsUpdate,
  updateOutletDefaults,
  updateOutletSettings,
} from "@/lib/outlet-settings";
import type { Outlet } from "@/lib/outlets";
import { OutletHeader, WithOutlet } from "./outlet-tabs";

/** The settings as the form holds them: the service charge is a switch and a text box. */
interface Values {
  orderTypes: OrderType[];
  paymentMethods: PaymentMethod[];
  billPrefix: string;
  billHeader: string;
  billFooter: string;
  rounding: Rounding;
  serviceCharge: boolean;
  serviceChargePercent: string;
  serviceChargeOrderTypes: OrderType[];
  printAfterPayment: boolean;
  packagingCharge: string;
  deliveryCharge: string;
}

const toValues = (s: OutletSettings): Values => ({
  orderTypes: s.orderTypes,
  paymentMethods: s.paymentMethods,
  billPrefix: s.billPrefix,
  billHeader: s.billHeader,
  billFooter: s.billFooter,
  rounding: s.rounding,
  serviceCharge: s.serviceChargePercent > 0,
  serviceChargePercent: s.serviceChargePercent > 0 ? String(s.serviceChargePercent) : "",
  serviceChargeOrderTypes: s.serviceChargeOrderTypes,
  printAfterPayment: s.printAfterPayment,
  packagingCharge: s.packagingChargePaise > 0 ? rupeesInput(s.packagingChargePaise) : "",
  deliveryCharge: s.deliveryChargePaise > 0 ? rupeesInput(s.deliveryChargePaise) : "",
});

// A charge that is not an amount becomes -1: it counts as a change, so Save is offered and says what is wrong.
// The kitchen's settings have their own screen (Outlet → Kitchen), so this form leaves them alone.
const fromValues = (v: Values): OutletSettings =>
  ({
  orderTypes: v.orderTypes,
  paymentMethods: v.paymentMethods,
  billPrefix: v.billPrefix.trim().toUpperCase(),
  billHeader: v.billHeader.trim(),
  billFooter: v.billFooter.trim(),
  rounding: v.rounding,
  serviceChargePercent: v.serviceCharge ? Number(v.serviceChargePercent) : 0,
  serviceChargeOrderTypes: v.serviceChargeOrderTypes,
  printAfterPayment: v.printAfterPayment,
  packagingChargePaise: parseRupees(v.packagingCharge.trim() === "" ? "0" : v.packagingCharge) ?? -1,
  deliveryChargePaise: parseRupees(v.deliveryCharge.trim() === "" ? "0" : v.deliveryCharge) ?? -1,
  }) as OutletSettings;

/** What is wrong with a charge typed into the form, or nothing. Empty means no charge. */
const chargeProblem = (text: string) => {
  if (text.trim() === "") return undefined;
  const paise = parseRupees(text);
  if (paise === undefined) return "Enter an amount in rupees, for example 10 or 12.50.";
  return paise > 100_000 ? "Enter 1,000 or less." : undefined;
};

/** The groups shown as sections, each resettable as a whole. */
const GROUPS = {
  orderTypes: ["orderTypes"],
  paymentMethods: ["paymentMethods"],
  bill: ["billPrefix", "billHeader", "billFooter", "rounding"],
  serviceCharge: ["serviceChargePercent", "serviceChargeOrderTypes"],
  printing: ["printAfterPayment"],
  charges: ["packagingChargePaise", "deliveryChargePaise"],
} as const satisfies Record<string, readonly SettingKey[]>;
type Group = keyof typeof GROUPS;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

interface Loaded {
  settings: OutletSettings;
  /** What applies when a setting is reset. */
  defaults: OutletSettings;
  /** The settings that have their own saved value. */
  own: SettingKey[];
}

interface Source {
  /** An outlet's own settings, or the defaults for all outlets. */
  mode: "outlet" | "defaults";
  load: (signal: AbortSignal) => Promise<Loaded>;
  save: (update: SettingsUpdate) => Promise<Loaded>;
}

type Errors = Partial<Record<keyof Values, string>>;

function SettingsForm({ source }: { source: Source }) {
  const outletMode = source.mode === "outlet";
  const [loaded, setLoaded] = useState<Loaded>();
  const [failed, setFailed] = useState(false);
  const [values, setValues] = useState<Values>();
  /** Settings to put back to the default when saving. */
  const [reset, setReset] = useState<SettingKey[]>([]);
  const [errors, setErrors] = useState<Errors>({});
  const [alert, setAlert] = useState<{ message: string; requestId?: string }>();
  const [notice, setNotice] = useState<string>();
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    source
      .load(controller.signal)
      .then((data) => {
        setLoaded(data);
        setValues(toValues(data.settings));
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
    // The source is fixed for the life of the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (failed) {
    return (
      <div role="alert" className="rounded-card border border-line bg-surface p-8 text-center">
        <p className="font-medium text-ink">The settings could not be loaded</p>
        <p className="mt-1 text-sm text-muted">Something went wrong. Please reload the page.</p>
      </div>
    );
  }
  if (!loaded || !values) return <Spinner label="Loading" />;

  const current = fromValues(values);
  const keys = Object.values(GROUPS).flat() as SettingKey[];
  const changedKeys = keys.filter((key) => !reset.includes(key) && !same(current[key], loaded.settings[key]));
  const dirty = changedKeys.length > 0 || reset.length > 0;
  /** True when a setting will have its own value after saving. */
  const hasOwn = (key: SettingKey) => !reset.includes(key) && (loaded.own.includes(key) || changedKeys.includes(key));

  const set = <K extends keyof Values>(name: K, value: Values[K], key: SettingKey = name as SettingKey) => {
    setValues((v) => v && { ...v, [name]: value });
    setReset((r) => r.filter((k) => k !== key));
    setErrors((e) => ({ ...e, [name]: undefined, ...(name === "serviceCharge" ? { serviceChargePercent: undefined } : {}) }));
    setAlert(undefined);
    setNotice(undefined);
  };

  const resetGroup = (group: Group) => {
    const groupKeys = GROUPS[group] as readonly SettingKey[];
    const next = { ...fromValues(values) } as Record<SettingKey, unknown>;
    for (const key of groupKeys) next[key] = loaded.defaults[key];
    setValues(toValues(next as unknown as OutletSettings));
    setReset((r) => [...r.filter((k) => !groupKeys.includes(k)), ...groupKeys.filter((k) => loaded.own.includes(k))]);
    setErrors({});
    setAlert(undefined);
    setNotice(undefined);
  };

  /** The status line and reset action under a section's description. */
  const aside = (group: Group) => {
    if (!outletMode) return undefined;
    const own = (GROUPS[group] as readonly SettingKey[]).some(hasOwn);
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={own ? "success" : "neutral"}>{own ? "Set for this outlet" : "Restaurant default"}</Badge>
        {own && (
          <button type="button" onClick={() => resetGroup(group)} className="rounded text-sm font-medium text-brand hover:text-brand-strong hover:underline focus-visible:outline-2 focus-visible:outline-brand">
            Use restaurant default
          </button>
        )}
      </div>
    );
  };

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!values || !loaded) return;
    const problems: Errors = {
      orderTypes: values.orderTypes.length === 0 ? "Choose at least one order type." : undefined,
      paymentMethods: values.paymentMethods.length === 0 ? "Choose at least one payment method." : undefined,
      billPrefix: outletMode ? billPrefixProblem(values.billPrefix) : undefined,
      serviceChargePercent: values.serviceCharge ? serviceChargeProblem(values.serviceChargePercent) : undefined,
      packagingCharge: chargeProblem(values.packagingCharge),
      deliveryCharge: chargeProblem(values.deliveryCharge),
      serviceChargeOrderTypes: values.serviceCharge && values.serviceChargeOrderTypes.length === 0 ? "Choose at least one order type for the service charge." : undefined,
    };
    for (const key of Object.keys(problems) as (keyof Values)[]) if (!problems[key]) delete problems[key];
    setErrors(problems);
    setAlert(undefined);
    setNotice(undefined);
    if (Object.keys(problems).length > 0) {
      setAlert({ message: "Some settings need your attention. They are marked below." });
      return;
    }
    const update: Record<string, unknown> = {};
    for (const key of changedKeys) update[key] = current[key];
    for (const key of reset) update[key] = null;
    if (!outletMode) delete update.billPrefix;
    setSaving(true);
    try {
      const next = await source.save(update as SettingsUpdate);
      setLoaded(next);
      setValues(toValues(next.settings));
      setReset([]);
      setNotice("Settings saved.");
    } catch (error) {
      const { fields, message, requestId } = readFormError(error);
      setErrors(fields as Errors);
      setAlert({ message: message ?? "Some settings need your attention. They are marked below.", requestId });
    } finally {
      setSaving(false);
    }
  }

  const discard = () => {
    setValues(toValues(loaded.settings));
    setReset([]);
    setErrors({});
    setAlert(undefined);
    setNotice(undefined);
  };

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      {alert && <FormAlert {...alert} />}

      <FormSection title="Order types" description="The kinds of order staff can take. Only these appear when an order is started." aside={aside("orderTypes")}>
        <CheckCards legend="Order types offered" name="orderTypes" options={ORDER_TYPES} value={values.orderTypes} onChange={(v) => set("orderTypes", v)} error={errors.orderTypes} />
      </FormSection>

      <FormSection title="Payment methods" description="How guests can pay. Only these appear when a bill is settled." aside={aside("paymentMethods")}>
        <CheckCards
          legend="Payment methods accepted"
          name="paymentMethods"
          options={PAYMENT_METHODS}
          value={values.paymentMethods}
          onChange={(v) => set("paymentMethods", v)}
          error={errors.paymentMethods}
        />
      </FormSection>

      <FormSection title="Bills" description="What is printed on a bill, and how its total is rounded." aside={aside("bill")}>
        {outletMode && (
          <TextField
            label="Bill number prefix"
            name="billPrefix"
            autoComplete="off"
            autoCapitalize="characters"
            maxLength={5}
            className="sm:col-span-2"
            hint={`Bill numbers start with this, then the financial year and a running number, for example ${values.billPrefix.trim().toUpperCase() || "BAN"}-2627-000123.`}
            value={values.billPrefix}
            onChange={(e) => set("billPrefix", e.target.value.toUpperCase())}
            error={errors.billPrefix}
          />
        )}
        <TextField
          label="Text at the top of the bill"
          optional
          name="billHeader"
          autoComplete="off"
          maxLength={200}
          className="sm:col-span-2"
          hint="Shown under the outlet's name, for example a tagline."
          value={values.billHeader}
          onChange={(e) => set("billHeader", e.target.value)}
          error={errors.billHeader}
        />
        <TextField
          label="Text at the bottom of the bill"
          optional
          name="billFooter"
          autoComplete="off"
          maxLength={200}
          className="sm:col-span-2"
          value={values.billFooter}
          onChange={(e) => set("billFooter", e.target.value)}
          error={errors.billFooter}
        />
        <ChoiceCards legend="Bill total" name="rounding" options={ROUNDING} value={values.rounding} onChange={(v) => set("rounding", v)} error={errors.rounding} />
      </FormSection>

      <FormSection
        title="Service charge"
        description="A percentage added to the bill before tax. In India a guest may ask for it to be removed, so staff can take it off any bill."
        aside={aside("serviceCharge")}
      >
        <ChoiceCards
          legend="Add a service charge to bills"
          name="serviceCharge"
          value={values.serviceCharge ? "on" : "off"}
          onChange={(v) => set("serviceCharge", v === "on", "serviceChargePercent")}
          options={[
            { value: "off", label: "No service charge", description: "Bills show only items and tax." },
            { value: "on", label: "Add a service charge", description: "Added to new bills of the order types you choose; staff can remove it." },
          ]}
        />
        {values.serviceCharge && (
          <TextField
            label="Service charge (%)"
            name="serviceChargePercent"
            inputMode="decimal"
            autoComplete="off"
            maxLength={5}
            hint="Up to 20. For example 5 or 7.5."
            value={values.serviceChargePercent}
            onChange={(e) => set("serviceChargePercent", e.target.value)}
            error={errors.serviceChargePercent}
          />
        )}
        {values.serviceCharge && (
          <CheckCards
            legend="Add it to"
            name="serviceChargeOrderTypes"
            options={ORDER_TYPES.filter((type) => values.orderTypes.includes(type.value) || values.serviceChargeOrderTypes.includes(type.value))}
            value={values.serviceChargeOrderTypes}
            onChange={(v) => set("serviceChargeOrderTypes", v)}
            error={errors.serviceChargeOrderTypes}
          />
        )}
      </FormSection>

      <FormSection title="Takeaway and delivery charges" description="A fixed amount added once to each takeaway or delivery bill. GST is charged on it at the restaurant's default rate. Leave empty for no charge." aside={aside("charges")}>
        <TextField
          label="Packaging charge for takeaway"
          optional
          name="packagingCharge"
          prefix="₹"
          inputMode="decimal"
          autoComplete="off"
          maxLength={8}
          placeholder="0"
          value={values.packagingCharge}
          onChange={(e) => set("packagingCharge", e.target.value, "packagingChargePaise")}
          error={errors.packagingCharge}
        />
        <TextField
          label="Delivery charge"
          optional
          name="deliveryCharge"
          prefix="₹"
          inputMode="decimal"
          autoComplete="off"
          maxLength={8}
          placeholder="0"
          value={values.deliveryCharge}
          onChange={(e) => set("deliveryCharge", e.target.value, "deliveryChargePaise")}
          error={errors.deliveryCharge}
        />
      </FormSection>

      <FormSection title="Printing" description="When the receipt is printed. Printers and their paper are set up on the outlet's Printers tab." aside={aside("printing")}>
        <ChoiceCards
          legend="After a bill is paid"
          name="printAfterPayment"
          value={values.printAfterPayment ? "on" : "off"}
          onChange={(v) => set("printAfterPayment", v === "on")}
          options={[
            { value: "off", label: "Print when asked", description: "The cashier presses Print receipt when the guest wants one." },
            { value: "on", label: "Print the receipt straight away", description: "The print window opens as soon as the bill is paid." },
          ]}
        />
      </FormSection>

      <SaveBar message={notice ?? (dirty ? "You have changes that are not saved." : undefined)}>
        <Button variant="secondary" disabled={saving || !dirty} onClick={discard}>
          Discard
        </Button>
        <Button type="submit" loading={saving} disabled={!dirty}>
          {saving ? "Saving" : "Save settings"}
        </Button>
      </SaveBar>
    </form>
  );
}

function OutletSettings({ outlet }: { outlet: Outlet }) {
  const { session } = useSession();
  // The defaults for every outlet are the owner's to change.
  const owner = can(session, "business.manage");
  const read = (r: { settings: OutletSettings; defaults: OutletSettings; overridden: SettingKey[] }): Loaded => ({ settings: r.settings, defaults: r.defaults, own: r.overridden });
  return (
    <>
      <p className="mb-4 rounded-card border border-line bg-surface px-5 py-3.5 text-sm text-muted">
        This outlet follows the restaurant defaults until you change a section here.
        {owner && (
          <>
            {" "}
            <Link href="/settings/outlet-defaults" className="font-medium text-brand hover:text-brand-strong hover:underline">
              Change the defaults for all outlets
            </Link>
          </>
        )}
      </p>
      <SettingsForm
        source={{
          mode: "outlet",
          load: (signal) => getOutletSettings(outlet.id, signal).then(read),
          save: (update) => updateOutletSettings(outlet.id, update).then(read),
        }}
      />
    </>
  );
}

export function OutletSettingsPage() {
  return (
    <RequirePermission permission="restaurant.manage">
      <div className="mx-auto max-w-4xl">
        <WithOutlet>
          {(outlet) => (
            <>
              <OutletHeader outlet={outlet} tab="settings" description="How this outlet takes orders and makes bills." />
              <OutletSettings outlet={outlet} />
            </>
          )}
        </WithOutlet>
      </div>
    </RequirePermission>
  );
}

export function OutletDefaultsPage() {
  // The defaults have no bill prefix: each outlet's own code is its prefix.
  const read = (r: { settings: Omit<OutletSettings, "billPrefix"> }): Loaded => {
    const settings = { ...r.settings, billPrefix: "" };
    return { settings, defaults: settings, own: [] };
  };
  return (
    <RequirePermission permission="business.manage">
      <div className="mx-auto max-w-4xl">
        <div className="mb-6">
          <Link href="/settings/restaurant" className="text-sm font-medium text-brand hover:text-brand-strong hover:underline">
            ← Restaurant settings
          </Link>
          <div className="mt-2">
            <PageHeader title="Defaults for all outlets" description="Every outlet works this way unless it has its own setting. Outlets that set their own value keep it." />
          </div>
        </div>
        <SettingsForm
          source={{
            mode: "defaults",
            load: (signal) => getOutletDefaults(signal).then(read),
            save: (update) => updateOutletDefaults(update).then(read),
          }}
        />
      </div>
    </RequirePermission>
  );
}
