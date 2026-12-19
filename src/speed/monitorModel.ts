import type { SpeedHudSnapshot } from "./types";
type Sample = Pick<
  SpeedHudSnapshot,
  "ts" | "totalTps" | "estimated" | "activeSessions" | "activeStreams" | "performance"
>;
export type Reading = {
  ts: number;
  tps: number | null;
  estimated: boolean;
  sessions: number;
  streams: number;
  ttft: number | null;
};
function valid(v: number | null) {
  return v != null && Number.isFinite(v) && v >= 0 ? v : null;
}

// Keep one observation per wall-clock second. No interpolation across hidden windows.
export function appendReading(history: Reading[], s: Sample): Reading[] {
  if (!Number.isFinite(s.ts)) return history;
  const bucket = Math.floor(s.ts / 1000);
  const next: Reading = {
    ts: s.ts,
    tps: valid(s.totalTps),
    estimated: s.estimated,
    sessions: s.activeSessions,
    streams: s.activeStreams,
    ttft: valid(s.performance.ttftAvgMs),
  };
  const last = history[history.length - 1];
  if (!last || last.ts > s.ts) return [next];
  return [...history.filter((p) => p.ts >= (bucket - 119) * 1000 && p.ts < bucket * 1000), next];
}

export type Signal = "tps" | "ttft" | "sessions" | "streams";
export function seriesFor(history: Reading[], key: Signal, seconds: number) {
  const end = history[history.length - 1]?.ts ?? 0;
  const start = end - seconds * 1000;
  type Point = { x: number; v: number; ts: number; estimated: boolean };
  const segments: Point[][] = [];
  let prev: number | null = null;
  let max = 0,
    sum = 0,
    count = 0,
    estimated = false;
  for (const p of history) {
    if (p.ts <= start) continue;
    const v = valid(p[key]);
    if (v === null) {
      prev = null;
      continue;
    }
    if (prev === null || p.ts - prev > 2500) segments.push([]);
    const approx = key === "tps" && p.estimated;
    segments[segments.length - 1].push({ x: (p.ts - start) / (end - start), ts: p.ts, v, estimated: approx });
    prev = p.ts;
    sum += v;
    count++;
    max = Math.max(max, v);
    estimated ||= approx;
  }
  const unit = 10 ** Math.floor(Math.log10(Math.max(max, 1)));
  const ceiling = Math.max(1, Math.ceil(max / unit) * unit);
  return {
    segments,
    ceiling,
    count,
    avg: count ? sum / count : null,
    max: count ? max : null,
    estimated,
  };
}
