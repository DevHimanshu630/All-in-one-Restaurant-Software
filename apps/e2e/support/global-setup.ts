import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type APIRequestContext, expect, request } from "@playwright/test";
import { API_URL } from "../playwright.config";
import { AUTH_DIR, PASSWORD, ROLES, type Role, type World } from "./world";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the API's replies are read loosely here
const ok = async (response: Awaited<ReturnType<APIRequestContext["get"]>>, what: string): Promise<any> => {
  expect(response.ok(), `${what}: ${response.status()} ${await response.text()}`).toBeTruthy();
  return response.status() === 204 ? null : response.json();
};

/**
 * Builds the restaurant the tests work in, through the API a real restaurant
 * uses: an owner, one person of every role, a small menu, some stock and a
 * recipe. Each run makes a new restaurant, so runs never meet.
 */
export default async function globalSetup() {
  mkdirSync(AUTH_DIR, { recursive: true });
  const run = Date.now().toString(36);
  const ownerEmail = `owner-${run}@e2e-test.example`;
  const owner = await request.newContext({ baseURL: `${API_URL}/` });
  const signedUp = await ok(await owner.post("auth/signup", { data: { restaurantName: "Spice Garden", name: "Asha Verma", email: ownerEmail, password: PASSWORD } }), "sign up");
  const outletId: string = signedUp.outlets[0].id;
  // The setup wizard is skipped: the tests start from a restaurant that is in use.
  await ok(await owner.patch("restaurant", { data: { legalName: "Spice Garden Foods Private Limited", phone: "9820012345", addressLine1: "12 MG Road", city: "Mumbai", state: "27", pinCode: "400001" } }), "restaurant details");
  await ok(await owner.post("restaurant/onboarding/complete"), "finish setup");
  await owner.storageState({ path: join(AUTH_DIR, "owner.json") });

  const mobiles = {} as World["mobiles"];
  for (const role of ROLES.filter((entry): entry is Exclude<Role, "owner"> => entry !== "owner")) {
    const mobile = `9${String(Math.floor(100_000_000 + Math.random() * 899_999_999))}`;
    const staff = await ok(await owner.post("staff", { data: { name: `Test ${role}`, role, mobile, outletIds: [outletId] } }), `add ${role}`);
    const person = await request.newContext({ baseURL: `${API_URL}/` });
    await ok(await person.post("auth/login", { data: { identifier: mobile, password: staff.temporaryPassword } }), `${role} first sign-in`);
    await ok(await person.post("auth/change-password", { data: { currentPassword: staff.temporaryPassword, newPassword: PASSWORD } }), `${role} new password`);
    await person.storageState({ path: join(AUTH_DIR, `${role}.json`) });
    await person.dispose();
    mobiles[role] = mobile;
  }

  const drinks = await ok(await owner.post("menu/categories", { data: { name: "Drinks" } }), "menu category");
  const tea = await ok(await owner.post("menu/items", { data: { name: "Masala Tea", categoryId: drinks.id, foodType: "veg", pricePaise: 2000 } }), "menu item");
  await ok(await owner.post("menu/items", { data: { name: "Samosa", categoryId: drinks.id, foodType: "veg", pricePaise: 1500 } }), "menu item");
  const stores = await ok(await owner.post("inventory/categories", { data: { name: "Stores" } }), "stock category");
  const milk = await ok(await owner.post("inventory/items", { data: { name: "Milk", categoryId: stores.id, baseUnit: "ml" } }), "stock item");
  await ok(await owner.post(`outlets/${outletId}/inventory/purchases`, { data: { billDate: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10), lines: [{ itemId: milk.id, quantity: 10, unit: "l", pricePaise: 6000 }] } }), "purchase");
  const milkPerTea = 100;
  await ok(await owner.post("recipes", { data: { kind: "dish", menuItemId: tea.id, activate: true, lines: [{ itemId: milk.id, quantity: milkPerTea, unit: "ml" }] } }), "recipe");

  const made: World = { run, ownerEmail, outletId, outletName: signedUp.outlets[0].name, mobiles, tea: { id: tea.id, name: tea.name, pricePaise: tea.pricePaise }, milk: { id: milk.id, name: milk.name }, milkPerTea };
  writeFileSync(join(AUTH_DIR, "world.json"), JSON.stringify(made, null, 2));
  await owner.dispose();
}
