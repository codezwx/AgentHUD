import { formatTpsCompact } from "./format";
import { appearance, type raceRows } from "./roster";
import { resolveVendor } from "./vendors";
import { characterId } from "./officeModel";
import { teams } from "./teams";

type Entrant = ReturnType<typeof raceRows>[number];
const paints = ["#51edcf", "#ff9a60", "#ab93ff", "#78c9ff", "#ff739c", "#f4db65"];

function teamNumber(id: string) {
  let n = 0;
  for (const c of id) n = (Math.imul(n, 31) + c.charCodeAt(0)) >>> 0;
  return n;
}

export function raceSpeed(tps: number) {
  if (tps > 0 && tps < 0.1) return "<0.1";
  return tps < 1000 ? tps.toFixed(1) : formatTpsCompact(tps);
}

export function startingGrid(entries: Entrant[]) {
  const leader = entries[0];
  return entries.slice(0, 6).map((entry, i) => {
    const number = teamNumber(entry.id);
    const vendor = "vendor" in entry ? appearance(entry) : null;
    const team = characterId(vendor?.packId);
    const tied = entry.tps === leader.tps;
    return {
      ...entry,
      rank: entries.findIndex((e) => e.tps === entry.tps) + 1,
      gap: leader.tps - entry.tps,
      gapEstimated: leader.estimated || entry.estimated,
      tied: tied && entries[1]?.tps === leader.tps,
      // Leave headroom for acceleration, even when just one model is streaming.
      position: entry.tps / (leader.tps + (entries.length === 1 ? 65 : 24)),
      paint: team ? teams[team].paint : "source" in entry ? entry.color : paints[number % paints.length],
      team,
      slot: i,
    };
  });
}

export type Driver = ReturnType<typeof startingGrid>[number];

// Require a change of order between two returning rivals. A competitor leaving
// the sample window or a tie breaking is not an overtake.
export function passes(previous: Driver[], current: Driver[]) {
  const before = new Map(previous.map((row) => [row.id, row.rank]));
  return current
    .filter((row) =>
      current.some(
        (rival) => rival.rank > row.rank && (before.get(rival.id) ?? Infinity) < (before.get(row.id) ?? 0),
      ),
    )
    .map((row) => row.id);
}

// Display-only preview. Never pass simulated speeds to the snapshot or peak tracker.
export function demoRace(seconds: number): Entrant[] {
  return [
    ["deepseek-v4.1-flash", "dsh"],
    ["gpt-6.3-astra", "codex"],
    ["claude-opus-4-5", "claude"],
    ["gemini-3-pro", "gemini"],
    ["qwen3.6-max", "opencode"],
  ]
    .map(([name, source], i) => {
      const vendor = resolveVendor(name, null);
      return {
        id: "demo-" + i,
        name,
        source,
        vendor,
        kind: "output" as const,
        streams: 1,
        estimated: false,
        color: vendor?.accent2 ?? paints[i],
        tps: 110 - i * 14 + 24 * Math.sin(seconds * 0.86 + i * 2) + 10 * Math.cos(seconds * 0.44 + i),
      };
    })
    .sort((a, b) => b.tps - a.tps);
}
