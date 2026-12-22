import { expect, test } from "@playwright/test";
import { PASSWORD, type Role, stateOf, world } from "../support/world";

test.describe("Signing in", () => {
  test("a wrong password is refused with a message, and the right one opens the dashboard", async ({ page }) => {
    const { ownerEmail } = world();
    await page.goto("/login");
    await page.locator('input[name="identifier"]').fill(ownerEmail);
    await page.locator('input[name="password"]').fill("not the password");
    await page.locator('button[type="submit"]').click();
    await expect(page.getByRole("alert").first()).toBeVisible();
    await expect(page).toHaveURL(/\/login/);

    await page.locator('input[name="password"]').fill(PASSWORD);
    await page.locator('button[type="submit"]').click();
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Recipes" })).toBeVisible();
  });

  test("someone who is not signed in is sent to the sign-in page", async ({ page }) => {
    await page.goto("/inventory");
    await expect(page).toHaveURL(/\/login/);
  });

  // Each role opens on the screen its work starts from, and sees only its own part of the menu.
  const homes: [Role, RegExp, string, string][] = [
    ["manager", /\/dashboard/, "Staff", "Settings"],
    ["cashier", /\/dashboard/, "POS & Billing", "Inventory"],
    ["waiter", /\/orders/, "Orders", "POS & Billing"],
    ["kitchen", /\/kitchen/, "Kitchen", "Orders"],
    ["storekeeper", /\/inventory/, "Inventory", "Kitchen"],
  ];
  for (const [role, home, has, hasNot] of homes) {
    test.describe(role, () => {
      test.use({ storageState: stateOf(role) });
      test(`a ${role} starts on their own screen`, async ({ page }) => {
        // Someone already signed in who opens the sign-in page is taken to their work.
        await page.goto("/login");
        await expect(page).toHaveURL(home);
        const menu = page.getByRole("navigation", { name: "Main" });
        await expect(menu.getByRole("link", { name: has, exact: true })).toBeVisible();
        await expect(menu.getByRole("link", { name: hasNot, exact: true })).toHaveCount(0);
      });
    });
  }
});
