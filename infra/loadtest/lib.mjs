// Shared by the load tests: an API client that keeps its own cookie, timing,
// and the test restaurants. Needs Node 22 and nothing else.
export const API = (process.env.LOAD_API_URL ?? "http://localhost:4100/api/v1").replace(/\/+$/, "");

// Load tests write thousands of bills. They are for a test server only.
export function refuseProduction() {
  const host = new URL(API).hostname;
  if (process.env.LOAD_ALLOW !== host && !["localhost", "127.0.0.1"].includes(host) && !/staging|stage|test/.test(host)) {
    console.error(`Refusing to load-test ${host}: it does not look like a staging address. Set LOAD_ALLOW=${host} only if it is one.`);
    process.exit(2);
  }
}

export class Client {
  cookie = "";
  async call(method, path, body) {
    const started = performance.now();
    let status = 0;
    let json;
    try {
      const res = await fetch(API + path, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(this.cookie ? { cookie: this.cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
      status = res.status;
      const set = res.headers.getSetCookie?.()[0];
      if (set) this.cookie = set.split(";")[0];
      json = status === 204 ? null : await res.json().catch(() => null);
    } catch {
      status = 0;
    }
    return { status, body: json, ms: performance.now() - started };
  }
}

export class Timings {
  rows = new Map();
  add(name, ms, ok) {
    const row = this.rows.get(name) ?? { times: [], errors: 0 };
    row.times.push(ms);
    if (!ok) row.errors++;
    this.rows.set(name, row);
  }
  of(name) {
    const row = this.rows.get(name) ?? { times: [], errors: 0 };
    const sorted = [...row.times].sort((a, b) => a - b);
    const at = (p) => (sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]) : 0);
    return { count: sorted.length, errors: row.errors, p50: at(50), p95: at(95), p99: at(99), max: Math.round(sorted.at(-1) ?? 0) };
  }
  table() {
    return [...this.rows.keys()].map((name) => ({ step: name, ...this.of(name) }));
  }
}

const ok = (res, what) => {
  if (res.status < 200 || res.status >= 300) throw new Error(`${what}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};

/** One restaurant with an outlet, a menu of `items` dishes and `terminals` cashiers signed in. */
export async function makeRestaurant(run, index, { items = 20, terminals = 1 } = {}) {
  const owner = new Client();
  const signed = ok(await owner.call("POST", "/auth/signup", { restaurantName: `Load ${index}`, name: `Owner ${index}`, email: `owner-${run}-${index}@load-test.example`, password: "blue kettle forty" }), "sign up");
  const outletId = signed.outlets[0].id;
  const category = ok(await owner.call("POST", "/menu/categories", { name: "Menu" }), "category");
  const menu = [];
  for (let i = 0; i < items; i++) {
    menu.push(ok(await owner.call("POST", "/menu/items", { name: `Dish ${i + 1}`, categoryId: category.id, foodType: "veg", pricePaise: 5000 + i * 500 }), "item"));
  }
  const cashiers = [];
  for (let t = 0; t < terminals; t++) {
    const mobile = `9${String(100_000_000 + Math.floor(Math.random() * 899_999_999))}`;
    const staff = ok(await owner.call("POST", "/staff", { name: `Cashier ${t + 1}`, role: "cashier", mobile, outletIds: [outletId] }), "staff");
    const cashier = new Client();
    ok(await cashier.call("POST", "/auth/login", { identifier: mobile, password: staff.temporaryPassword }), "cashier sign-in");
    ok(await cashier.call("POST", "/auth/change-password", { currentPassword: staff.temporaryPassword, newPassword: "green ladder sixty" }), "cashier password");
    cashiers.push(cashier);
  }
  return { owner, outletId, tenantId: signed.tenant.id, menu, cashiers };
}

/**
 * Listens to an outlet's live updates the way a kitchen or billing screen
 * does, and notes when each change about a bill arrived.
 */
export function listen(client, outletId) {
  const seen = new Map(); // bill id -> time its first change arrived
  const state = { connected: false, dropped: 0, events: 0, seen, stop: () => undefined };
  const controller = new AbortController();
  state.stop = () => controller.abort();
  (async () => {
    try {
      const res = await fetch(`${API}/outlets/${outletId}/stream`, { headers: { cookie: client.cookie, accept: "text/event-stream" }, signal: controller.signal });
      if (!res.ok || !res.body) { state.dropped++; return; }
      state.connected = true;
      const decoder = new TextDecoder();
      let buffer = "";
      for await (const chunk of res.body) {
        buffer += decoder.decode(chunk, { stream: true });
        let end;
        while ((end = buffer.indexOf("\n\n")) !== -1) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const data = block.split("\n").find((line) => line.startsWith("data:"));
          if (!data) continue;
          try {
            const event = JSON.parse(data.slice(5));
            if (event?.billId && !seen.has(event.billId)) seen.set(event.billId, performance.now());
            if (event?.topic) state.events++;
          } catch {
            // a keep-alive line
          }
        }
      }
      if (!controller.signal.aborted) state.dropped++;
    } catch {
      if (!controller.signal.aborted) state.dropped++;
    }
  })();
  return state;
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function report(title, rows, checks) {
  console.log(`\n${title}`);
  console.table(rows);
  let failed = 0;
  for (const [name, pass, detail] of checks) {
    console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
    if (!pass) failed++;
  }
  console.log(failed === 0 ? "\nEvery target met." : `\n${failed} target${failed === 1 ? "" : "s"} missed.`);
  return failed;
}
