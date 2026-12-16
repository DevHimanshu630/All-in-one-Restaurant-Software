"use client";

import { SelectField } from "@/components/ui/select-field";
import { TextField } from "@/components/ui/text-field";
import { type Address, INDIAN_STATES } from "@/lib/india";

/** Address fields shared by the restaurant profile and the outlet form. */
export function AddressFields({
  value,
  errors,
  onChange,
}: {
  value: Address;
  errors: Partial<Record<keyof Address, string>>;
  onChange: (field: keyof Address, value: string) => void;
}) {
  const field = (name: keyof Address) => ({
    name,
    value: value[name],
    error: errors[name],
    onChange: (e: { target: { value: string } }) => onChange(name, e.target.value),
  });
  return (
    <>
      <TextField label="Address" autoComplete="address-line1" className="sm:col-span-2" {...field("addressLine1")} />
      <TextField label="Address line 2" optional autoComplete="address-line2" className="sm:col-span-2" {...field("addressLine2")} />
      <TextField label="Area or locality" optional autoComplete="address-level3" {...field("area")} />
      <TextField label="City" autoComplete="address-level2" {...field("city")} />
      <SelectField label="State" autoComplete="address-level1" {...field("state")}>
        <option value="">Choose a state</option>
        {INDIAN_STATES.map((state) => (
          <option key={state.code} value={state.code}>
            {state.name}
          </option>
        ))}
      </SelectField>
      <TextField label="PIN code" inputMode="numeric" autoComplete="postal-code" maxLength={6} {...field("pinCode")} />
    </>
  );
}
