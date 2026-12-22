// Load test of the main API endpoints. Jira: RMS-323.
//
//   node infra/loadtest/api.mjs
//
//   LOAD_API_URL     the API of the test server (default http://localhost:4100/api/v1)
//   LOAD_RESTAURANTS restaurants to create and use (default 10)
//   LOAD_USERS       people working at the same time (default 20)
//   LOAD_SECONDS     how long to run (default 30)
//
// The server must run with RATE_LIMIT=off: every request here comes from one
// address, which is not how real restaurants arrive.
import { readFileSync } from "node:fs";
import { Timings, makeRestaurant, refuseProduction, report } from "./lib.mjs";

refuseProduction();
const targets = JSON.parse(readFileSync(new URL("./targets.json", import.meta.url))).api;
const run = Date.now().toString(36);
const count = Number(process.env.LOAD_RESTAURANTS ?? 10);
const users = Number(process.env.LOAD_USERS ?? 20);
const seconds = Number(process.env.LOAD_SECONDS ?? 30);

console.log(`Creating ${count} restaurants…`);
const restaurants = [];
for (let i = 0; i < count; i++) restaurants.push(await makeRestaurant(run, i));

const timings = new Timings();
const reads = [
  ["read: menu items", (r) => r.owner.call("GET", "/menu/items")],
  ["read: outlet menu for billing", (r) => r.cashiers[0].call("GET", `/outlets/${r.outletId}/menu?channel=takeaway`)],
  ["read: open bills", (r) => r.cashiers[0].call("GET", `/outlets/${r.outletId}/bills`)],
  ["read: who am I", (r) => r.cashiers[0].call("GET", "/auth/me")],
  ["read: stock list", (r) => r.owner.call("GET", `/outlets/${r.outletId}/inventory/stock?page=1`)],
];
const writes = [
  ["write: new bill", async (r) => {
    const bill = await r.cashiers[0].call("POST", `/outlets/${r.outletId}/bills`, { orderType: "takeaway" });
    if (bill.status === 201) r.bill = bill.body.id;
    return bill;
  }],
  ["write: add a line", async (r) => {
    if (!r.bill) return { status: 200, ms: 0, skip: true };
    return r.cashiers[0].call("POST", `/bills/${r.bill}/lines`, { itemId: r.menu[Math.floor(Math.random() * r.menu.length)].id, quantity: 1 });
  }],
];

const until = Date.now() + seconds * 1000;
console.log(`Running ${users} people for ${seconds} s…`);
await Promise.all(
  Array.from({ length: users }, async (_, user) => {
    const mine = restaurants[user % restaurants.length];
    // Each person keeps to their own bill, as a cashier at a counter does.
    const self = { ...mine, bill: undefined };
    while (Date.now() < until) {
      // Four reads for every write, roughly what the screens do.
      const pool = Math.random() < 0.8 ? reads : writes;
      const [name, work] = pool[Math.floor(Math.random() * pool.length)];
      const res = await work(self);
      if (!res.skip) timings.add(name, res.ms, res.status >= 200 && res.status < 300);
    }
  }),
);

const rows = timings.table();
const total = rows.reduce((sum, row) => sum + row.count, 0);
const errors = rows.reduce((sum, row) => sum + row.errors, 0);
const checks = rows.map((row) => {
  const limit = row.step.startsWith("read") ? targets.readP95Ms : targets.writeP95Ms;
  return [`${row.step} p95 at most ${limit} ms`, row.p95 <= limit, `${row.p95} ms`];
});
checks.push([`errors at most ${targets.errorRatePercent}%`, (errors / total) * 100 <= targets.errorRatePercent, `${errors} of ${total}`]);
console.log(`\n${total} requests in ${seconds} s = ${Math.round(total / seconds)} a second, from ${users} people across ${count} restaurants.`);
process.exit(report("API endpoints", rows, checks) === 0 ? 0 : 1);
