"use client";

import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { SelectField } from "@/components/ui/select-field";
import { TextField } from "@/components/ui/text-field";
import { readFormError } from "@/lib/auth";
import { type Category, createCategory, formatRate, type TaxRate, updateCategory } from "@/lib/menu";
import { nameProblem } from "@/lib/validation";

/** Adds a category, or edits the one given. */
export function CategoryDialog({ category, taxRates, onClose, onSaved }: { category?: Category; taxRates: TaxRate[]; onClose: () => void; onSaved: (category: Category) => void }) {
  const [name, setName] = useState(category?.name ?? "");
  const [description, setDescription] = useState(category?.description ?? "");
  const [taxRateId, setTaxRateId] = useState(category?.taxRateId ?? "");
  const [active, setActive] = useState(category ? category.status === "active" : true);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [alert, setAlert] = useState<string>();
  const [saving, setSaving] = useState(false);
  const fallback = taxRates.find((rate) => rate.isDefault);
  // A rate that was switched off stays listed while this category still uses it.
  const choices = taxRates.filter((rate) => rate.status === "active" || rate.id === category?.taxRateId);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const problem = nameProblem(name, "the category's name");
    setErrors({ name: problem });
    setAlert(undefined);
    if (problem) return;
    setSaving(true);
    try {
      const input = { name, description, taxRateId: taxRateId || null };
      onSaved(category ? await updateCategory(category.id, { ...input, status: active ? "active" : "inactive" }) : await createCategory(input));
    } catch (error) {
      const { fields, message } = readFormError(error);
      setErrors(fields);
      setAlert(message);
      setSaving(false);
    }
  }

  return (
    <Dialog open onClose={onClose} title={category ? "Edit category" : "Add category"} description={category ? undefined : "A group of items, such as Starters or Beverages. It is added at the end of the menu."}>
      <form onSubmit={onSubmit} noValidate className="space-y-4 pb-5">
        {alert && <FormAlert message={alert} />}
        <TextField
          label="Name"
          name="name"
          autoFocus
          autoComplete="off"
          maxLength={60}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setErrors((v) => ({ ...v, name: undefined }));
          }}
          error={errors.name}
        />
        <TextField label="Description" optional name="description" autoComplete="off" maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} error={errors.description} />
        <SelectField
          label="GST for items in this category"
          name="taxRateId"
          value={taxRateId}
          onChange={(e) => setTaxRateId(e.target.value)}
          error={errors.taxRateId}
          hint="An item can still have its own rate."
        >
          <option value="">Restaurant default{fallback ? ` (${fallback.name})` : ""}</option>
          {choices.map((rate) => (
            <option key={rate.id} value={rate.id}>
              {rate.name} · {formatRate(rate.rateBps)}
            </option>
          ))}
        </SelectField>
        {category && (
          <label className="flex cursor-pointer items-start gap-3 rounded-control border border-line p-3">
            <input type="checkbox" name="active" checked={active} onChange={(e) => setActive(e.target.checked)} className="mt-0.5 size-4 accent-brand" />
            <span>
              <span className="block text-sm font-medium text-ink">Show this category for ordering</span>
              <span className="block text-sm text-muted">Untick to pause the whole category without archiving it.</span>
            </span>
          </label>
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" loading={saving}>
            {saving ? "Saving" : category ? "Save category" : "Add category"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
