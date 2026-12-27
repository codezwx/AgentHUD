import assert from "node:assert/strict";
import { withDesktopModule } from "./desktop-ssr-loader.mjs";

await withDesktopModule("/src/dashboard/quota/SubscriptionBook.tsx", ({ parseCents, renewalDays, planTotals, renewalSummary, nextDate, activePlan }) => {
  assert.equal(nextDate({renewal:"2028-01-31"}),"2028-02-29");
  assert.equal(nextDate({renewal:"2028-02-29",anchor:31}),"2028-03-31");
  assert.equal(nextDate({renewal:"2028-02-29",annual:true}),"2029-02-28");
  assert.deepEqual([{}, {status:"paused"}, {status:"cancelled"}, {status:"active"}].map(activePlan), [true,false,false,true]);
  const dates = ["2025-12-31","2026-01-01","2026-01-04","2026-01-30","2026-01-31"];
  const renewals = dates.map((renewal,i)=>({renewal, currency:i===2?"usd":"cny", cents:199, annual:i===3}));
  assert.deepEqual(renewalSummary(renewals, new Date(2026,0,1).getTime()),
    {overdue:1,due:2,upcoming:[["cny",398],["usd",199]]});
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
await withDesktopModule("/src/dashboard/quota/QuotaPace.tsx", ({ quotaPace }) => {
  const h = 3600000;
  const samples = [60,70,80].map((usedPct, i) => ({ ts: (i+1)*h/2, usedPct, resetAt: 4*h }));
  const now = 1.5*h;
  assert.deepEqual(quotaPace(samples, now), { rate: 20, minutes: 60, count: 3, runOut: 2.5*h, reset: 4*h, reachesReset: true });
  assert.equal(quotaPace(samples.map(s => ({ ...s, resetAt: 2*h })), now).runOut, null);
  assert.equal(quotaPace(samples, now + h/4), null);
  assert.equal(quotaPace(samples, now - 1), null);
  assert.equal(quotaPace(samples.slice(1), now), null);
  for (const change of [{ resetAt: 3*h }, { resetAt: null }, { usedPct: 55 }, { ts: h/2 }, { usedPct: 80 }, { usedPct: NaN }]) {
    assert.equal(quotaPace([samples[0], { ...samples[1], ...change }, samples[2]], now), null);
  }
  const slow = samples.map((s,i) => ({ ...s, resetAt: h*100, usedPct: i }));
  assert.equal(quotaPace(slow, now).reachesReset, false);
  assert.equal(quotaPace(slow, now).runOut, null);
});
console.log("Local subscriptions, month comparisons, prices, quota pace and calendar tests passed.");
