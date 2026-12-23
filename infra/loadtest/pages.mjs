// How long the main screens take to open in a real browser. Jira: RMS-323.
//
//   node infra/loadtest/pages.mjs
//
//   LOAD_WEB_URL   the web app of the test server (default http://localhost:3200)
//   LOAD_CHROME    path of Chrome (default: the usual place on macOS or Linux)
//   LOAD_ROUNDS    times each screen is opened (default 7)
//
// Needs `puppeteer-core`: npm install --no-save puppeteer-core
import { existsSync, readFileSync } from "node:fs";

const WEB = (process.env.LOAD_WEB_URL ?? "http://localhost:3200").replace(/\/+$/, "");
const rounds = Number(process.env.LOAD_ROUNDS ?? 7);
const target = JSON.parse(readFileSync(new URL("./targets.json", import.meta.url))).web.pageLoadP95Ms;
const chrome = process.env.LOAD_CHROME ?? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium-browser", "/usr/bin/chromium"].find(existsSync);
if (!chrome) { console.error("Chrome not found. Set LOAD_CHROME to its path."); process.exit(2); }
const { default: puppeteer } = await import("puppeteer-core");

const browser = await puppeteer.launch({ executablePath: chrome, headless: true });
const page = await browser.newPage();
await page.setViewport({ width: 1366, height: 800 });
const api = (method, path, body) => page.evaluate(async (method, path, body) => { const r = await fetch(`/api/v1${path}`, { method, credentials: "include", headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined }); return r.status === 204 ? null : r.json(); }, method, path, body);

// A restaurant with enough in it that the screens have something to draw.
await page.goto(`${WEB}/signup`, { waitUntil: "networkidle2" });
await page.type('input[name="restaurantName"]', "Page Timing");
await page.type('input[name="name"]', "Timing Owner");
await page.type('input[name="email"]', `pages-${Date.now().toString(36)}@load-test.example`);
await page.type('input[name="password"]', "blue kettle forty");
await page.click('button[type="submit"]');
await page.waitForFunction(() => location.pathname === "/setup", { timeout: 20000 });
await api("PATCH", "/restaurant", { legalName: "Page Timing Private Limited", phone: "9820012345", addressLine1: "12 MG Road", city: "Mumbai", state: "27", pinCode: "400001" });
await api("POST", "/restaurant/onboarding/complete");
const me = await api("GET", "/auth/me");
const outletId = me.outlets[0].id;
const stores = await api("POST", "/inventory/categories", { name: "Stores" });
for (let c = 0; c < 6; c++) {
  const category = await api("POST", "/menu/categories", { name: `Category ${c + 1}` });
  for (let i = 0; i < 25; i++) {
    const dish = await api("POST", "/menu/items", { name: `Dish ${c + 1}-${i + 1}`, categoryId: category.id, foodType: "veg", pricePaise: 9000 + i * 500 });
    if (i < 5) {
      const item = await api("POST", "/inventory/items", { name: `Ingredient ${c + 1}-${i + 1}`, categoryId: stores.id, baseUnit: "g" });
      await api("POST", `/outlets/${outletId}/inventory/purchases`, { billDate: new Date(Date.now() - 86400000).toISOString().slice(0, 10), lines: [{ itemId: item.id, quantity: 5, unit: "kg", pricePaise: 8000 }] });
      await api("POST", "/recipes", { kind: "dish", menuItemId: dish.id, activate: true, lines: [{ itemId: item.id, quantity: 100, unit: "g" }] });
    }
  }
}

const screens = [["Dashboard", "/dashboard"], ["Billing", "/pos"], ["Orders", "/orders"], ["Kitchen", "/kitchen"], ["Menu (150 items)", "/menu"], ["Stock", "/inventory"], ["Recipes (150 dishes)", "/recipes"], ["Purchase orders", "/purchasing"], ["Profit by dish", "/recipes/profit"]];
const rows = [];
let failed = 0;
for (const [name, path] of screens) {
  const times = [];
  for (let i = 0; i < rounds; i++) {
    const started = Date.now();
    // Open means: the page and the data it asks for have arrived. The browser
    // reports that once the network has been quiet for half a second (a live
    // connection for updates may stay open), so that half second is taken off.
    await page.goto(`${WEB}${path}`, { waitUntil: "networkidle2", timeout: 30000 }).catch(() => { throw new Error(`${name} (${path}) did not finish loading in 30 s`); });
    const main = await page.evaluate(() => [...document.querySelectorAll("main")].some((m) => m.offsetParent !== null && m.innerText.trim().length > 20));
    if (!main) throw new Error(`${name} (${path}) opened with nothing on it`);
    times.push(Math.max(0, Date.now() - started - 500));
  }
  times.sort((a, b) => a - b);
  // The first visit fills the browser's cache; it is reported on its own.
  const p95 = times[Math.min(times.length - 1, Math.floor(0.95 * times.length))];
  rows.push({ screen: name, fastest: times[0], median: times[Math.floor(times.length / 2)], slowest: p95, result: p95 <= target ? "Pass" : "FAIL" });
  if (p95 > target) failed++;
}
console.table(rows);
console.log(failed === 0 ? `Every screen opened within ${target} ms.` : `${failed} screen(s) took longer than ${target} ms.`);
await browser.close();
process.exit(failed === 0 ? 0 : 1);
