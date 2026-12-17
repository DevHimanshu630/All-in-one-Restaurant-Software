"use client";

import { Pencil, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { RequirePermission } from "@/components/session/require-permission";
import { useSession } from "@/components/session/session-provider";
import { ActionMenu } from "@/components/ui/action-menu";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { ChoiceCards, FormSection } from "@/components/ui/form-section";
import { SaveBar } from "@/components/ui/save-bar";
import { Spinner } from "@/components/ui/spinner";
import { TextField } from "@/components/ui/text-field";
import { ApiError } from "@/lib/api-client";
import { readFormError } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { deleteModifierGroup, FOOD_TYPES, type FoodType, getModifierGroup, groupRule, listModifierGroups, type ModifierGroup, optionsLine, parseRupees, rupeesText, saveModifierGroup } from "@/lib/menu";
import { nameProblem } from "@/lib/validation";

const primaryLink = "inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-control bg-brand px-4 text-sm font-medium text-on-brand hover:bg-brand-strong";

function NotEditor() {
  return (
    <div role="alert" className="rounded-card border border-line bg-surface p-8 text-center">
      <p className="font-medium text-ink">Only the owner can change add-ons</p>
      <p className="mt-1 text-sm text-muted">Add-ons are part of the menu shared by every outlet, so they are changed by the owner, or by a manager who works at every outlet.</p>
      <Link href="/menu" className="mt-4 inline-flex h-10 items-center rounded-control border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-canvas">
        Back to the menu
      </Link>
    </div>
  );
}

function Groups() {
  const { session } = useSession();
  const editor = session.sharedMenuEditor;
  const [groups, setGroups] = useState<ModifierGroup[]>();
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [deleting, setDeleting] = useState<ModifierGroup>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "danger"; text: string }>();

  useEffect(() => {
    const controller = new AbortController();
    listModifierGroups(controller.signal)
      .then(setGroups)
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [reload]);

  if (failed) {
    return (
      <div role="alert" className="rounded-card border border-line bg-surface p-8 text-center">
        <p className="font-medium text-ink">The add-ons could not be loaded</p>
        <p className="mt-1 text-sm text-muted">Something went wrong. Please reload the page.</p>
      </div>
    );
  }
  if (!groups) return <Spinner label="Loading" />;

  return (
    <>
      <div className="mb-6">
        <Link href="/menu" className="text-sm font-medium text-brand hover:text-brand-strong hover:underline">
          ← Menu
        </Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
          <PageHeader title="Add-ons" description="Groups of extras and choices, such as extra toppings or choice of bread. Make a group once, then offer it with any item." />
          {editor && (
            <Link href="/menu/addon" className={primaryLink}>
              <Plus aria-hidden className="size-4" />
              Add group
            </Link>
          )}
        </div>
      </div>

      {notice && (
        <div role="status" className={cn("mb-4 rounded-control border px-4 py-3 text-sm text-ink", notice.tone === "success" ? "border-success/25 bg-success-soft" : "border-danger/25 bg-danger-soft")}>
          {notice.text}
        </div>
      )}

      {groups.length === 0 ? (
        <div className="rounded-card border border-line bg-surface p-10 text-center">
          <p className="font-medium text-ink">No add-on groups yet</p>
          <p className="mx-auto mt-1 max-w-sm text-sm text-muted">{editor ? "For example “Extra toppings” with cheese and butter, or “Choice of bread” where the guest must pick one." : "The owner has not added any."}</p>
          {editor && (
            <Link href="/menu/addon" className={cn(primaryLink, "mt-4")}>
              <Plus aria-hidden className="size-4" />
              Add your first group
            </Link>
          )}
        </div>
      ) : (
        <ul className="divide-y divide-line rounded-card border border-line bg-surface">
          {groups.map((group) => (
            <li key={group.id} className={cn("flex items-start gap-3 px-5 py-4", group.status === "inactive" && "bg-canvas/50")}>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-[15px] font-medium text-ink">
                  {editor ? (
                    <Link href={`/menu/addon?id=${group.id}`} className="hover:underline">
                      {group.name}
                    </Link>
                  ) : (
                    group.name
                  )}
                  <Badge tone={group.minSelect > 0 ? "warning" : "neutral"}>{groupRule(group)}</Badge>
                  {group.status === "inactive" && <Badge>Switched off</Badge>}
                </p>
                <p className="mt-1 text-sm text-muted">{optionsLine(group.options) || "No options on sale"}</p>
                <p className="mt-1 text-xs text-muted">{group.usedBy === 0 ? "Not offered with any item yet" : group.usedBy === 1 ? "Offered with 1 item" : `Offered with ${group.usedBy} items`}</p>
              </div>
              {editor && (
                <ActionMenu
                  label={`Actions for ${group.name}`}
                  items={[
                    { label: "Edit", icon: Pencil, href: `/menu/addon?id=${group.id}` },
                    { label: "Delete", icon: Trash2, danger: true, onSelect: () => setDeleting(group) },
                  ]}
                />
              )}
            </li>
          ))}
        </ul>
      )}

      {deleting && (
        <Dialog
          open
          onClose={() => setDeleting(undefined)}
          title={`Delete ${deleting.name}?`}
          description={deleting.usedBy > 0 ? `It is offered with ${deleting.usedBy === 1 ? "1 item" : `${deleting.usedBy} items`}. Remove it from them first, or open it and switch it off instead.` : "This removes the group and its options for good."}
          footer={
            <>
              <Button variant="secondary" onClick={() => setDeleting(undefined)} disabled={busy}>
                {deleting.usedBy > 0 ? "Close" : "Cancel"}
              </Button>
              {deleting.usedBy === 0 && (
                <Button
                  loading={busy}
                  className="bg-danger hover:bg-danger/90"
                  onClick={() => {
                    setBusy(true);
                    setNotice(undefined);
                    deleteModifierGroup(deleting.id)
                      .then(() => {
                        setNotice({ tone: "success", text: `${deleting.name} is deleted.` });
                        setReload((n) => n + 1);
                      })
                      .catch((error: unknown) => setNotice({ tone: "danger", text: error instanceof ApiError ? error.message : "Something went wrong. Please try again." }))
                      .finally(() => {
                        setBusy(false);
                        setDeleting(undefined);
                      });
                  }}
                >
                  Delete
                </Button>
              )}
            </>
          }
        />
      )}
    </>
  );
}

export function AddonsPage() {
  return (
    <RequirePermission permission="menu.manage">
      <div className="mx-auto max-w-3xl">
        <Groups />
      </div>
    </RequirePermission>
  );
}

// --- One group ---------------------------------------------------------------

interface OptionRow {
  id?: string;
  name: string;
  price: string;
  foodType: FoodType | "";
  active: boolean;
}
interface Values {
  name: string;
  rule: "optional" | "required";
  min: string;
  max: string;
  active: boolean;
  options: OptionRow[];
}
const NEW: Values = { name: "", rule: "optional", min: "1", max: "1", active: true, options: [{ name: "", price: "", foodType: "", active: true }] };

type Errors = { name?: string; min?: string; max?: string; options?: string; rows?: Record<number, { name?: string; price?: string }> };

function validate(values: Values): Errors {
  const errors: Errors = {};
  errors.name = nameProblem(values.name, "the group's name");
  const max = Number(values.max);
  const min = values.rule === "required" ? Number(values.min) : 0;
  const onSale = values.options.filter((o) => o.active).length;
  if (!/^\d{1,2}$/.test(values.max) || max < 1) errors.max = "Enter 1 or more.";
  if (values.rule === "required") {
    if (!/^\d{1,2}$/.test(values.min) || min < 1) errors.min = "Enter 1 or more.";
    else if (!errors.max && min > max) errors.max = "This cannot be less than the number the guest must choose.";
    else if (min > onSale) errors.min = "There are not enough options on sale to choose this many.";
  }
  if (values.options.length === 0) errors.options = "Add at least one option.";
  const names = values.options.map((o) => o.name.trim().toLowerCase());
  const rows: NonNullable<Errors["rows"]> = {};
  values.options.forEach((option, index) => {
    const name = option.name.trim() === "" ? "Enter a name." : names.indexOf(names[index]) !== index ? "Two options have this name." : undefined;
    const price = option.price.trim() !== "" && parseRupees(option.price) === undefined ? "Enter an amount such as 20 or 20.50." : undefined;
    if (name || price) rows[index] = { name, price };
  });
  if (Object.keys(rows).length > 0) errors.rows = rows;
  for (const key of Object.keys(errors) as (keyof Errors)[]) if (!errors[key]) delete errors[key];
  return errors;
}

function GroupForm() {
  const router = useRouter();
  const { session } = useSession();
  const [id, setId] = useState<string>();
  const [phase, setPhase] = useState<"loading" | "ready" | "missing" | "failed">("loading");
  const [original, setOriginal] = useState<Values>(NEW);
  const [values, setValues] = useState<Values>(NEW);
  const [usedBy, setUsedBy] = useState(0);
  const [errors, setErrors] = useState<Errors>({});
  const [alert, setAlert] = useState<{ message: string; requestId?: string }>();
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const groupId = new URLSearchParams(window.location.search).get("id") ?? undefined;
    const controller = new AbortController();
    // A new group has nothing to load; the empty promise keeps both paths the same.
    (groupId ? getModifierGroup(groupId, controller.signal) : Promise.resolve(undefined))
      .then((group) => {
        if (group) {
          const loaded: Values = {
            name: group.name,
            rule: group.minSelect > 0 ? "required" : "optional",
            min: String(Math.max(1, group.minSelect)),
            max: String(group.maxSelect),
            active: group.status === "active",
            options: group.options.map((o) => ({ id: o.id, name: o.name, price: o.pricePaise === 0 ? "" : rupeesText(o.pricePaise), foodType: o.foodType ?? "", active: o.status === "active" })),
          };
          setId(group.id);
          setUsedBy(group.usedBy);
          setOriginal(loaded);
          setValues(loaded);
        }
        setPhase("ready");
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setPhase(error instanceof ApiError && (error.status === 404 || error.status === 400) ? "missing" : "failed");
      });
    return () => controller.abort();
  }, []);

  if (phase === "loading") return <Spinner label="Loading" />;
  if (phase !== "ready") {
    return (
      <div role="alert" className="rounded-card border border-line bg-surface p-8 text-center">
        <p className="font-medium text-ink">{phase === "missing" ? "This add-on group does not exist" : "The group could not be loaded"}</p>
        <p className="mt-1 text-sm text-muted">{phase === "missing" ? "It may have been opened from an old link." : "Something went wrong. Please try again."}</p>
        <Link href="/menu/addons" className="mt-4 inline-flex h-10 items-center rounded-control border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-canvas">
          Back to add-ons
        </Link>
      </div>
    );
  }
  if (!session.sharedMenuEditor) return <NotEditor />;

  const set = <K extends keyof Values>(name: K, value: Values[K]) => {
    setValues((v) => ({ ...v, [name]: value }));
    setErrors((e) => ({ ...e, [name === "rule" ? "min" : name]: undefined }));
    setAlert(undefined);
  };
  const changeOption = (index: number, change: Partial<OptionRow>) => {
    setValues((v) => ({ ...v, options: v.options.map((o, i) => (i === index ? { ...o, ...change } : o)) }));
    setErrors((e) => ({ ...e, rows: undefined, options: undefined, min: undefined }));
    setAlert(undefined);
  };
  const dirty = JSON.stringify(values) !== JSON.stringify(original);
  const input = "h-11 w-full min-w-0 rounded-control border bg-surface px-3 text-[15px] text-ink hover:border-muted/60 focus:outline-2 focus:outline-offset-1";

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
      await saveModifierGroup(id, {
        name: values.name,
        minSelect: values.rule === "required" ? Number(values.min) : 0,
        maxSelect: Number(values.max),
        status: values.active ? "active" : "inactive",
        options: values.options.map((o) => ({ id: o.id, name: o.name, pricePaise: o.price.trim() === "" ? 0 : parseRupees(o.price)!, foodType: o.foodType || null, status: o.active ? "active" : "inactive" })),
      });
      router.push("/menu/addons");
    } catch (error) {
      const { fields, message, requestId } = readFormError(error);
      const rows: NonNullable<Errors["rows"]> = {};
      for (const [key, text] of Object.entries(fields)) {
        const match = /^options\.(\d+)\.(name|pricePaise)$/.exec(key);
        if (match) rows[Number(match[1])] = { ...rows[Number(match[1])], [match[2] === "name" ? "name" : "price"]: text };
      }
      setErrors({ name: fields.name, min: fields.minSelect, max: fields.maxSelect, options: fields.options, rows: Object.keys(rows).length > 0 ? rows : undefined });
      setAlert({ message: message ?? "Some fields need your attention. They are marked below.", requestId });
      setSaving(false);
    }
  }

  return (
    <>
      <div className="mb-6">
        <Link href="/menu/addons" className="text-sm font-medium text-brand hover:text-brand-strong hover:underline">
          ← Add-ons
        </Link>
        <div className="mt-2">
          <PageHeader title={id ? original.name : "Add add-on group"} description={id ? (usedBy === 0 ? "Not offered with any item yet." : `Offered with ${usedBy === 1 ? "1 item" : `${usedBy} items`}. Changes apply to all of them, for new orders.`) : "A set of extras or choices a guest can add to an item."} />
        </div>
      </div>

      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {alert && <FormAlert {...alert} />}

        <FormSection title="Group" description="What staff see when taking the order, for example “Extra toppings” or “Choice of bread”.">
          <TextField
            label="Group name"
            name="name"
            autoComplete="off"
            autoFocus={!id}
            maxLength={60}
            className="sm:col-span-2"
            value={values.name}
            onChange={(e) => set("name", e.target.value)}
            error={errors.name}
          />
          <ChoiceCards
            legend="Does the guest have to choose?"
            name="rule"
            value={values.rule}
            onChange={(v) => set("rule", v)}
            options={[
              { value: "optional", label: "Optional", description: "The item can be ordered without choosing anything, like extra toppings." },
              { value: "required", label: "Required", description: "The item cannot be added until the guest chooses, like choice of bread." },
            ]}
          />
          {values.rule === "required" && <TextField label="Must choose at least" name="min" inputMode="numeric" autoComplete="off" maxLength={2} value={values.min} onChange={(e) => set("min", e.target.value)} error={errors.min} />}
          <TextField label="Can choose up to" name="max" inputMode="numeric" autoComplete="off" maxLength={2} hint="1 means a single choice." value={values.max} onChange={(e) => set("max", e.target.value)} error={errors.max} />
        </FormSection>

        <FormSection title="Options" description="What the guest can pick, in the order shown. Leave the price empty for a free choice. Set a food type only when the option changes the dish, such as adding chicken.">
          <div className="sm:col-span-2">
            <ul className="space-y-3">
              {values.options.map((option, index) => (
                <li key={option.id ?? `new-${index}`} className={cn("rounded-control border border-line p-3", !option.active && "bg-canvas/60")}>
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 sm:grid-cols-[minmax(0,1fr)_7rem_8.5rem_auto]">
                    <div>
                      <input
                        aria-label={`Option ${index + 1} name`}
                        placeholder="Name, for example Extra cheese"
                        maxLength={60}
                        value={option.name}
                        onChange={(e) => changeOption(index, { name: e.target.value })}
                        className={cn(input, errors.rows?.[index]?.name ? "border-danger focus:outline-danger" : "border-line focus:border-brand focus:outline-brand")}
                      />
                      {errors.rows?.[index]?.name && <p className="mt-1 text-sm text-danger">{errors.rows[index].name}</p>}
                    </div>
                    <button
                      type="button"
                      aria-label={`Remove option ${option.name || index + 1}`}
                      onClick={() => {
                        setValues((v) => ({ ...v, options: v.options.filter((_, i) => i !== index) }));
                        setErrors((e) => ({ ...e, rows: undefined }));
                      }}
                      className="flex size-11 items-center justify-center rounded-control text-muted hover:bg-canvas hover:text-danger focus-visible:outline-2 focus-visible:outline-brand sm:order-last"
                    >
                      <Trash2 aria-hidden className="size-4" />
                    </button>
                    <div>
                      <div className={cn("flex h-11 items-center rounded-control border bg-surface focus-within:outline-2 focus-within:outline-offset-1", errors.rows?.[index]?.price ? "border-danger focus-within:outline-danger" : "border-line focus-within:border-brand focus-within:outline-brand")}>
                        <span className="pl-3 text-sm text-muted">+₹</span>
                        <input
                          aria-label={`Option ${index + 1} extra price`}
                          inputMode="decimal"
                          placeholder="0"
                          maxLength={12}
                          value={option.price}
                          onChange={(e) => changeOption(index, { price: e.target.value })}
                          className="h-full min-w-0 flex-1 rounded-control bg-transparent px-2 text-[15px] text-ink outline-none placeholder:text-muted/70"
                        />
                      </div>
                      {errors.rows?.[index]?.price && <p className="mt-1 text-sm text-danger">{errors.rows[index].price}</p>}
                    </div>
                    <select
                      aria-label={`Option ${index + 1} food type`}
                      value={option.foodType}
                      onChange={(e) => changeOption(index, { foodType: e.target.value as FoodType | "" })}
                      className={cn(input, "border-line focus:border-brand focus:outline-brand")}
                    >
                      <option value="">Same as item</option>
                      {FOOD_TYPES.map((type) => (
                        <option key={type.value} value={type.value}>
                          {type.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <label className="mt-2.5 inline-flex cursor-pointer items-center gap-2 text-sm text-ink">
                    <input type="checkbox" checked={option.active} onChange={(e) => changeOption(index, { active: e.target.checked })} className="size-4 accent-brand" aria-label={`Option ${index + 1} on sale`} />
                    On sale
                  </label>
                </li>
              ))}
            </ul>
            {errors.options && <p role="alert" className="mt-2 text-sm text-danger">{errors.options}</p>}
            {values.options.length < 40 && (
              <button
                type="button"
                onClick={() => {
                  setValues((v) => ({ ...v, options: [...v.options, { name: "", price: "", foodType: "", active: true }] }));
                  setErrors((e) => ({ ...e, options: undefined }));
                }}
                className="mt-3 inline-flex h-9 items-center gap-1.5 rounded-control px-2 text-sm font-medium text-brand hover:bg-brand-soft focus-visible:outline-2 focus-visible:outline-brand"
              >
                <Plus aria-hidden className="size-4" />
                Add another option
              </button>
            )}
          </div>
        </FormSection>

        {id && (
          <FormSection title="In use" description="Switch a group off to stop offering it everywhere without removing it from each item.">
            <ChoiceCards
              legend="This group is"
              name="active"
              value={values.active ? "on" : "off"}
              onChange={(v) => set("active", v === "on")}
              options={[
                { value: "on", label: "Offered", description: "Shown with the items it is ticked for." },
                { value: "off", label: "Switched off", description: "Not offered with any item until you switch it on again." },
              ]}
            />
          </FormSection>
        )}

        <SaveBar message={dirty ? "You have changes that are not saved." : undefined}>
          <Link href="/menu/addons" className="inline-flex h-10 items-center justify-center rounded-control border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-canvas">
            Cancel
          </Link>
          <Button type="submit" loading={saving} disabled={Boolean(id) && !dirty}>
            {saving ? "Saving" : id ? "Save changes" : "Add group"}
          </Button>
        </SaveBar>
      </form>
    </>
  );
}

export function AddonFormPage() {
  return (
    <RequirePermission permission="menu.manage">
      <div className="mx-auto max-w-4xl">
        <GroupForm />
      </div>
    </RequirePermission>
  );
}
