import { readFileSync } from "node:fs";
import { join } from "node:path";

export const AUTH_DIR = join(import.meta.dirname, "..", ".auth");
export const PASSWORD = "green ladder sixty";
export const ROLES = ["owner", "manager", "cashier", "waiter", "kitchen", "storekeeper"] as const;
export type Role = (typeof ROLES)[number];

/** The saved sign-in of a role, for `test.use({ storageState })`. */
export const stateOf = (role: Role) => join(AUTH_DIR, `${role}.json`);

/** What the global setup created: the restaurant every test works in. */
export interface World {
  run: string;
  ownerEmail: string;
  outletId: string;
  outletName: string;
  /** How each staff member signs in: their mobile number. */
  mobiles: Record<Exclude<Role, "owner">, string>;
  tea: { id: string; name: string; pricePaise: number };
  milk: { id: string; name: string };
  /** Millilitres of milk one cup of tea takes, by its recipe. */
  milkPerTea: number;
}

export const world = (): World => JSON.parse(readFileSync(join(AUTH_DIR, "world.json"), "utf8")) as World;
