// Peak hour at the POS: many outlets and terminals making bills at once,
// with the load raised in steps. Checks speed and, more important, that
// nothing is lost or numbered twice. Jira: RMS-324.
//
//   node infra/loadtest/pos-peak.mjs
//
//   LOAD_API_URL    the API of the test server (default http://localhost:4100/api/v1)
//   LOAD_OUTLETS    outlets, one restaurant each (default 20; the target scenario is 100)
//   LOAD_TERMINALS  terminals per outlet (default 3)
//   LOAD_STEPS      bills a minute at each step (default "150,300,450")
//   LOAD_STEP_SECONDS  seconds at each step (default 20)
import { readFileSync } from "node:fs";
import { Timings, listen, makeRestaurant, refuseProduction, report, sleep } from "./lib.mjs";

refuseProduction();
const targets = JSON.parse(readFileSync(new URL("./targets.json", import.meta.url))).posPeak;
const run = Date.now().toString(36);
const outlets = Number(process.env.LOAD_OUTLETS ?? 20);
const terminals = Number(process.env.LOAD_TERMINALS ?? 3);
const steps = (process.env.LOAD_STEPS ?? "150,300,450").split(",").map(Number);
const stepSeconds = Number(process.env.LOAD_STEP_SECONDS ?? 20);

console.log(`Creating ${outlets} outlets with ${terminals} terminals each…`);
const restaurants = [];
for (let i = 0; i < outlets; i++) restaurants.push(await makeRestaurant(run, i, { terminals }));
// One more restaurant that takes no part: its requests must not suffer.
const bystander = await makeRestaurant(run, "quiet");

// A screen at the first outlet stays open through the whole run, as a kitchen display would.
const screen = listen(restaurants[0].owner, restaurants[0].outletId);
await sleep(500);
const liveDelays = []; // ms between a payment being answered and the screen hearing of that bill

const sold = []; // what each finished sale should look like on the server
let failedSales = 0;

async function sale(restaurant, cashier, timings) {
  const started = performance.now();
  const step = async (name, work) => {
    const res = await work();
    const good = res.status >= 200 && res.status < 300;
    timings.add(name, res.ms, good);
    if (!good) throw new Error(`${name}: ${res.status} ${JSON.stringify(res.body?.error?.details ?? res.body)?.slice(0, 300)}`);
    return res.body;
  };
  try {
    const bill = await step("new bill", () => cashier.call("POST", `/outlets/${restaurant.outletId}/bills`, { orderType: "takeaway" }));
    let expected = 0;
    let current = bill;
    for (let i = 0; i < 3; i++) {
      const item = restaurant.menu[Math.floor(Math.random() * restaurant.menu.length)];
      expected += item.pricePaise;
      current = await step("add a line", () => cashier.call("POST", `/bills/${bill.id}/lines`, { itemId: item.id, quantity: 1 }));
    }
    // Paid in full by UPI: the bill is issued and settled in one request, as at the counter.
    const paid = await step("issue and pay", () => cashier.call("POST", `/bills/${bill.id}/payments`, { idempotencyKey: crypto.randomUUID(), method: "upi", amountPaise: current.amounts.duePaise }));
    timings.add("whole sale", performance.now() - started, true);
    sold.push({ outletId: restaurant.outletId, billId: bill.id, expected, number: paid.invoiceNumber, answered: performance.now() });
  } catch (error) {
    failedSales++;
    if (failedSales <= 3) console.error("  sale failed:", error.message);
  }
}

const results = [];
for (const perMinute of steps) {
  const timings = new Timings();
  const quiet = new Timings();
  const gap = 60_000 / perMinute;
  const until = Date.now() + stepSeconds * 1000;
  const running = [];
  let n = 0;
  const watch = (async () => {
    while (Date.now() < until) {
      const res = await bystander.cashiers[0].call("GET", `/outlets/${bystander.outletId}/menu?channel=takeaway`);
      quiet.add("other restaurant", res.ms, res.status === 200);
      await sleep(250);
    }
  })();
  console.log(`\n${perMinute} bills a minute for ${stepSeconds} s…`);
  while (Date.now() < until) {
    const restaurant = restaurants[n % restaurants.length];
    const cashier = restaurant.cashiers[Math.floor(n / restaurants.length) % terminals];
    running.push(sale(restaurant, cashier, timings));
    n++;
    await sleep(gap);
  }
  await Promise.all([...running, watch]);
  results.push({ perMinute, started: n, timings, quiet: quiet.of("other restaurant") });
  console.table(timings.table());
}

// --- Correctness: read back from the server what was sold.
console.log("\nChecking what the server holds…");
const numbers = new Map();
let wrongTotals = 0;
let missing = 0;
const reader = new Map(restaurants.map((r) => [r.outletId, r.owner]));
for (const one of sold) {
  const res = await reader.get(one.outletId).call("GET", `/bills/${one.billId}`);
  if (res.status !== 200 || res.body.status !== "paid") { missing++; continue; }
  // Prices here include no extra charges and tax is on top or inside by the restaurant's setting; the items alone must add up.
  const items = res.body.lines.filter((line) => !line.void).reduce((sum, line) => sum + line.unitPricePaise * line.quantity, 0);
  if (items !== one.expected) wrongTotals++;
  const list = numbers.get(one.outletId) ?? [];
  list.push(res.body.invoiceNumber);
  numbers.set(one.outletId, list);
}
let duplicates = 0;
let gaps = 0;
for (const list of numbers.values()) {
  if (new Set(list).size !== list.length) duplicates += list.length - new Set(list).size;
  const seqs = list.map((number) => Number(String(number).split("-").at(-1))).sort((a, b) => a - b);
  if (seqs.length && seqs.at(-1) - seqs[0] + 1 !== seqs.length) gaps++;
}

// Live updates: every sale at the watched outlet must have reached its open screen.
await sleep(1500);
const watched = sold.filter((one) => one.outletId === restaurants[0].outletId);
let unheard = 0;
for (const one of watched) {
  const at = screen.seen.get(one.billId);
  if (at === undefined) unheard++;
  else liveDelays.push(Math.max(0, at - one.answered));
}
screen.stop();
liveDelays.sort((a, b) => a - b);
const liveP95 = liveDelays.length ? Math.round(liveDelays[Math.min(liveDelays.length - 1, Math.floor(0.95 * liveDelays.length))]) : 0;

const last = results.find((r) => r.perMinute === targets.billsPerMinute) ?? results.at(-1);
const started = results.reduce((sum, r) => sum + r.started, 0);
const stepNames = ["new bill", "add a line", "issue and pay"];
const checks = [
  ...stepNames.map((name) => [`at ${last.perMinute} a minute, "${name}" p95 at most ${targets.stepP95Ms} ms`, last.timings.of(name).p95 <= targets.stepP95Ms, `${last.timings.of(name).p95} ms`]),
  [`at ${last.perMinute} a minute, a whole sale p95 at most ${targets.wholeSaleP95Ms} ms`, last.timings.of("whole sale").p95 <= targets.wholeSaleP95Ms, `${last.timings.of("whole sale").p95} ms`],
  [`failed sales at most ${targets.errorRatePercent}%`, (failedSales / started) * 100 <= targets.errorRatePercent, `${failedSales} of ${started}`],
  ["every sale that finished is on the server, paid", missing === 0, `${sold.length - missing} of ${sold.length}`],
  ["no bill number was given twice", duplicates === 0, `${duplicates} duplicates`],
  ["bill numbers have no gap within an outlet", gaps === 0, `${gaps} outlets with a gap`],
  ["every bill holds exactly the items that were rung up", wrongTotals === 0, `${wrongTotals} wrong`],
  ["the open screen stayed connected for the whole run", screen.connected && screen.dropped === 0, `${screen.events} changes received`],
  [`every sale reached the open screen within ${targets.liveUpdateP95Ms} ms (p95)`, unheard === 0 && liveP95 <= targets.liveUpdateP95Ms, `${watched.length - unheard} of ${watched.length} heard, p95 ${liveP95} ms`],
  ["a restaurant taking no part stayed fast and without errors", last.quiet.errors === 0 && last.quiet.p95 <= targets.stepP95Ms, `p95 ${last.quiet.p95} ms, ${last.quiet.errors} errors`],
];
const summary = results.map((r) => ({ "bills a minute": r.perMinute, sales: r.started, "whole sale p50": r.timings.of("whole sale").p50, "whole sale p95": r.timings.of("whole sale").p95, "other restaurant p95": r.quiet.p95 }));
console.log(`\n${outlets} outlets, ${terminals} terminals each. The target scenario is ${targets.outlets} outlets at ${targets.billsPerMinute} bills a minute.`);
process.exit(report("POS peak hour", summary, checks) === 0 ? 0 : 1);
