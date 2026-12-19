import type { Currency } from "../../types";

export type DailyCost = {
  start: number; end: number; requests: number; usd: number; cny: number; missing: number;
};

export interface BudgetHistory {
  from: number;
  to: number;
  days?: DailyCost[];
  daily?: DailyCost[][];
}

/** Only complete local days set the pace. Today's spend is already in amount. */
export function monthlyForecast(history: BudgetHistory, indexes: number[], currency: Currency,
  amount: number, limit: number, missing: number) {
  const { from, to, days, daily } = history;
  const now = new Date(to);
  const year = now.getFullYear(), month = now.getMonth(), date = now.getDate();
  const midnight = new Date(year, month, date).getTime();
  const tomorrow = new Date(year, month, date + 1).getTime();
  const daysLeft = new Date(year, month + 1, 0).getDate() - date;
  const fraction = (tomorrow - to) / (tomorrow - midnight);
  const remaining = Math.max(0, limit - amount);
  // A daily allowance divides the remaining funds among calendar dates, including today.
  const allowance = missing ? null : Math.floor(remaining * 100 / (daysLeft + 1) + 1e-9) / 100;
  const result = { allowance, remaining, dates: daysLeft + 1 };
  if (missing || !days || !daily || from !== new Date(year, month, 1).getTime()) {
    return { ...result, estimate: null };
  }
  const complete = days.filter(day => day.end <= midnight).slice(-7);
  const costs = new Map(complete.map(day => [day.start, { amount: 0, requests: 0 }]));
  for (const index of indexes) {
    const bins = daily[index];
    if (!bins) return { ...result, estimate: null };
    for (const day of bins) {
      const entry = costs.get(day.start);
      if (!entry) continue;
      if (day.missing || !Number.isFinite(day[currency])) return { ...result, estimate: null };
      entry.amount += day[currency];
      entry.requests += day.requests;
    }
  }
  const samples = [...costs.values()];
  const active = samples.filter(day => day.requests > 0).length;
  if (active < 3) return { ...result, estimate: null };
  const pace = samples.reduce((sum, day) => sum + day.amount, 0) / samples.length;
  const total = amount + pace * (daysLeft + fraction);
  const exceeds = total > limit + limit * 1e-12;
  // Exact end-of-day exhaustion belongs to the day just funded.
  let hit: number | null = null;
  if (remaining > 0 && pace > 0 && total >= limit * (1 - 1e-12)) {
    const offset = Math.max(0, Math.ceil(remaining / pace - fraction - 1e-12));
    hit = new Date(year, month, date + Math.min(daysLeft, offset)).getTime();
  }
  return { ...result, estimate: { active, days: samples.length, pace, total, exceeds, hit } };
}
