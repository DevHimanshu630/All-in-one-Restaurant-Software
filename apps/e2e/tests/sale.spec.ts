import { expect, request, test } from "@playwright/test";
import { API_URL } from "../playwright.config";
import { stateOf, world } from "../support/world";

/** Stock in hand of an item, read the way the stock screen reads it. */
async function stockOf(itemId: string): Promise<number> {
  const owner = await request.newContext({ baseURL: `${API_URL}/`, storageState: stateOf("owner") });
  const response = await owner.get(`outlets/${world().outletId}/inventory/stock/${itemId}`);
  expect(response.ok()).toBeTruthy();
  const { quantity } = (await response.json()) as { quantity: number };
  await owner.dispose();
  return quantity;
}

test.describe("A sale at the counter", () => {
  test.use({ storageState: stateOf("cashier") });

  test("the cashier bills two teas, takes payment, and the milk leaves the stock", async ({ page }) => {
    const { tea, milk, milkPerTea } = world();
    const before = await stockOf(milk.id);

    await page.goto("/pos");
    const menu = page.getByRole("region", { name: "Menu" });
    const item = menu.getByRole("button", { name: new RegExp(`^${tea.name},`) });
    await item.click();
    await item.click();
    const bill = page.getByRole("complementary", { name: "Bill" });
    await expect(bill.getByLabel(`${tea.name}: quantity`)).toHaveValue("2");

    await bill.getByRole("button", { name: /^Take payment/ }).click();
    const pay = page.getByRole("dialog");
    await pay.getByRole("radio", { name: "UPI" }).click();
    await pay.getByRole("button", { name: /^Record .* by UPI/ }).click();
    await expect(pay.getByText("Payment received")).toBeVisible();
    await expect(pay.getByText(/Bill no\. /)).toBeVisible();

    // The stock is deducted a few seconds after the bill is issued.
    await expect.poll(() => stockOf(milk.id), { timeout: 20_000, intervals: [1000] }).toBe(before - 2 * milkPerTea);
  });

  test("the bill screen works on a phone @phone", async ({ page }) => {
    await page.goto("/pos");
    await expect(page.getByText(world().tea.name).first()).toBeVisible();
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(sideways).toBeLessThanOrEqual(1);
  });
});
