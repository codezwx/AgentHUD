import type { Currency, LiveSession } from "../../types";
import { taskRetryStats, type TaskGroup } from "./taskTimeline";

export const clueKinds = ["cache", "growth", "retry", "agents"] as const;
export type Clue = { kind: typeof clueKinds[number]; session: LiveSession; value: number; share?: number };

/** Compare phases within one session only. Show the largest change and its evidence. */
export function taskClues(task: TaskGroup, currency: Currency): Clue[] {
  let cache: Clue | undefined, growth: Clue | undefined, retry: Clue | undefined;
  let agents: Clue | undefined, agentCost = 0, partial = task.missing;
  for (const { session: s, depth } of task.members) {
    const cost = currency === "usd" ? s.cost_usd : s.cost_cny;
    if (s.unpriced_requests || !Number.isFinite(cost) || cost < 0) partial = true;
    if (depth) {
      agentCost += cost;
      if (cost > (agents?.value ?? 0)) agents = { kind: "agents", value: cost, session: s };
    }
    const retries = s.retry_stats?.retries ?? 0;
    if (retries > (retry?.value ?? 0)) retry = { kind: "retry", value: retries, session: s };
    const phases = s.insights?.phases;
    if (!phases) continue;
    const [a, b] = phases;
    if (Math.min(a.samples, b.samples) < 2) continue;
    if (a.cache_ratio != null && b.cache_ratio != null && a.cache_ratio <= 1 && b.cache_ratio >= 0) {
      const drop = (a.cache_ratio - b.cache_ratio) * 100;
      if (drop >= 20 - 1e-9 && drop > (cache?.value ?? 0)) cache = { kind: "cache", session: s, value: drop };
    }
    const delta = b.mean_prompt - a.mean_prompt;
    if (a.mean_prompt > 0 && delta >= 4096 && delta >= a.mean_prompt * 0.5 && delta > (growth?.value ?? 0)) {
      growth = { kind: "growth", session: s, value: delta };
    }
  }
  const clues: Clue[] = [];
  if (cache) clues.push(cache);
  if (growth) clues.push(growth);
  if (retry) {
    const stats = taskRetryStats(task.members);
    if (stats.supported) clues.push({ ...retry, value: stats.total.retries });
  }
  if (agents && !partial && task[currency] > 0) {
    clues.push({ ...agents, value: agentCost, share: Math.min(1, agentCost / task[currency]) });
  }
  return clues;
}
