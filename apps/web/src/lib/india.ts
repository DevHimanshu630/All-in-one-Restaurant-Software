// Indian reference data and format checks. The same list and rules are in
// apps/api/src/common/india.ts; change both together. The API is the
// authority: these checks only give an answer without waiting for it.

export const INDIAN_STATES = [
  { code: "35", name: "Andaman and Nicobar Islands" },
  { code: "37", name: "Andhra Pradesh" },
  { code: "12", name: "Arunachal Pradesh" },
  { code: "18", name: "Assam" },
  { code: "10", name: "Bihar" },
  { code: "04", name: "Chandigarh" },
  { code: "22", name: "Chhattisgarh" },
  { code: "26", name: "Dadra and Nagar Haveli and Daman and Diu" },
  { code: "07", name: "Delhi" },
  { code: "30", name: "Goa" },
  { code: "24", name: "Gujarat" },
  { code: "06", name: "Haryana" },
  { code: "02", name: "Himachal Pradesh" },
  { code: "01", name: "Jammu and Kashmir" },
  { code: "20", name: "Jharkhand" },
  { code: "29", name: "Karnataka" },
  { code: "32", name: "Kerala" },
  { code: "38", name: "Ladakh" },
  { code: "31", name: "Lakshadweep" },
  { code: "23", name: "Madhya Pradesh" },
  { code: "27", name: "Maharashtra" },
  { code: "14", name: "Manipur" },
  { code: "17", name: "Meghalaya" },
  { code: "15", name: "Mizoram" },
  { code: "13", name: "Nagaland" },
  { code: "21", name: "Odisha" },
  { code: "34", name: "Puducherry" },
  { code: "03", name: "Punjab" },
  { code: "08", name: "Rajasthan" },
  { code: "11", name: "Sikkim" },
  { code: "33", name: "Tamil Nadu" },
  { code: "36", name: "Telangana" },
  { code: "16", name: "Tripura" },
  { code: "09", name: "Uttar Pradesh" },
  { code: "05", name: "Uttarakhand" },
  { code: "19", name: "West Bengal" },
] as const;

export function stateName(code: string | null | undefined): string | undefined {
  return INDIAN_STATES.find((s) => s.code === code)?.name;
}

const GSTIN_FORMAT = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const GSTIN_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

export function gstinCheckCharacter(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const product = GSTIN_CHARS.indexOf(first14[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36];
}

export function gstinProblem(value: string, state?: string): string | undefined {
  const gstin = value.trim().toUpperCase();
  if (!gstin) return "Enter the GSTIN of this outlet.";
  if (!GSTIN_FORMAT.test(gstin)) return "A GSTIN has 15 characters, for example 27AAPFU0939F1ZV.";
  if (gstinCheckCharacter(gstin.slice(0, 14)) !== gstin[14]) {
    return "This GSTIN is not valid. Check it for a typing mistake.";
  }
  if (state && gstin.slice(0, 2) !== state) {
    return `This GSTIN belongs to ${stateName(gstin.slice(0, 2)) ?? "another state"}, but the address is in ${stateName(state)}.`;
  }
}

export function pinProblem(value: string): string | undefined {
  if (!/^[1-9][0-9]{5}$/.test(value.trim())) return "Enter a 6-digit PIN code.";
}

export function fssaiProblem(value: string): string | undefined {
  if (!/^[0-9]{14}$/.test(value.trim())) return "An FSSAI licence number has 14 digits.";
}

export function phoneProblem(value: string): string | undefined {
  const digits = value.replace(/[\s()+-]/g, "").replace(/^(?:91|0)(?=\d{10}$)/, "");
  if (!/^[1-9]\d{9}$/.test(digits)) {
    return "Enter a 10-digit phone number, with the area code for a landline.";
  }
}

/** "+912223456789" → "+91 22234 56789". */
export function formatPhone(phone: string | null): string {
  const match = /^\+91(\d{5})(\d{5})$/.exec(phone ?? "");
  return match ? `+91 ${match[1]} ${match[2]}` : (phone ?? "");
}

export interface Address {
  addressLine1: string;
  addressLine2: string;
  area: string;
  city: string;
  state: string;
  pinCode: string;
}

export const EMPTY_ADDRESS: Address = {
  addressLine1: "",
  addressLine2: "",
  area: "",
  city: "",
  state: "",
  pinCode: "",
};

/** Field messages for an address, keyed like the API's field names. */
export function addressProblems(address: Address): Partial<Record<keyof Address, string>> {
  const problems: Partial<Record<keyof Address, string>> = {};
  if (address.addressLine1.trim().length < 3) problems.addressLine1 = "Enter the address.";
  if (address.city.trim().length < 2) problems.city = "Enter the city.";
  if (!address.state) problems.state = "Choose a state.";
  const pin = pinProblem(address.pinCode);
  if (pin) problems.pinCode = pin;
  return problems;
}
