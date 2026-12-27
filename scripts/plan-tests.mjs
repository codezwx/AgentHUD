import assert from "node:assert/strict";
import { withDesktopModule } from "./desktop-ssr-loader.mjs";

await withDesktopModule("/src/dashboard/quota/SubscriptionBook.tsx", ({ parseCents, renewalDays, planTotals }) => {
  assert.equal(parseCents("1.01"), 101);
  assert.equal(parseCents("0.1"), 10);
  assert.equal(parseCents("19.99"), 1999);
  assert.equal(parseCents("0"), 0);
  for (const s of ["", "-1", "1e3", "0.001", "1000000000", "a"]) assert.equal(parseCents(s), null);
  assert.equal(renewalDays("2028-03-01", new Date(2028,1,28,23,59).getTime()), 2);
  assert.equal(renewalDays("2026-03-08", new Date(2026,2,9,0,1).getTime()), -1);
  assert.deepEqual(planTotals([{ currency: "cny", annual: true, cents: 12000 },
    { currency: "usd", annual: false, cents: 2000 }, { currency: "cny", annual: false, cents: 101 }]),
    [{ currency: "cny", monthly: 11.01, yearly: 132.12 }, { currency: "usd", monthly: 20, yearly: 240 }]);
});
await withDesktopModule("/src/dashboard/quota/PlanComparison.tsx", ({ closedMonths, comparePlans }) => {
  const months = closedMonths(new Date(2026,0,1).getTime());
  assert.equal(months[0], "2025-12");
  assert.equal(months.at(-1), "2025-01");
  const plan = { currency: "usd", cents: 2000, source: "codex" };
  const plans = [plan, { ...plan, annual: true, cents: 12000 }, { ...plan, source: "claude" }];
  const usage = { requests: 12, active_days: 4, missing: 0, usd: 60, cny: 430 };
  assert.deepEqual(comparePlans(plans, "codex", usage), { currency: "usd", estimated: 60, monthly: 30, ratio: 2 });
  assert.equal(comparePlans(plans, "codex", { ...usage, missing: 1 }), "partial");
  assert.equal(comparePlans(plans, "codex", { ...usage, requests: 0 }), "none");
  assert.equal(comparePlans([{ ...plan, cents: 0 }], "codex", usage).ratio, null);
  assert.equal(comparePlans([...plans, { ...plan, currency: "cny" }], "codex", usage), "mixed");
});
console.log("Local subscriptions, month comparisons, prices and calendar tests passed.");
