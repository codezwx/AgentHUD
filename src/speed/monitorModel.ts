import type { SpeedHudSnapshot } from "./types";
import { memberId } from "./roster";
import { clamp } from "./format";
type Sample = Pick<
  SpeedHudSnapshot,
  "ts" | "totalTps" | "estimated" | "activeSessions" | "activeStreams" | "performance"
> &
  Partial<Pick<SpeedHudSnapshot, "models" | "outputUsdPerSec">>;
type Throughput = { tps: number; streams: number; estimated: boolean; ttft: number | null; samples: number };
export type Reading = {
  ts: number;
  tps: number | null;
  estimated: boolean;
  sessions: number;
  streams: number;
  ttft: number | null;
  cost: number | null;
  members?: Map<string, Throughput>;
};
function valid(v: number | null) {
  return v != null && Number.isFinite(v) && v >= 0 ? v : null;
}

// Keep one observation per wall-clock second. No interpolation across hidden windows.
export function appendReading(history: Reading[], s: Sample, trackModels = false): Reading[] {
  if (!Number.isFinite(s.ts)) return history;
  const bucket = Math.floor(s.ts / 1000);
  const next: Reading = {
    ts: s.ts,
    tps: valid(s.totalTps),
    estimated: s.estimated,
    sessions: s.activeSessions,
    streams: s.activeStreams,
    ttft: valid(s.performance.ttftAvgMs),
    cost: valid(s.outputUsdPerSec ?? null),
  };
  // Match the roster's source + model identity, even when providers change or
  // several providers contribute to the same model in a single observation.
  if (trackModels && s.models?.length) {
    next.members = new Map();
    for (const model of s.models) {
      if (valid(model.tps) === null) continue;
      const key = memberId(model.source, model.modelId);
      const entry = next.members.get(key) ?? { tps: 0, streams: 0, estimated: false, ttft: null, samples: 0 };
      const latency = valid(model.ttftMs);
      const count = model.ttftSamples ?? 1;
      if (latency !== null && count > 0) {
        entry.ttft = ((entry.ttft ?? 0) * entry.samples + latency * count) / (entry.samples + count);
        entry.samples += count;
      }
      entry.tps += model.tps;
      entry.streams += model.streams;
      entry.estimated ||= model.estimated;
      next.members.set(key, entry);
    }
  }
  const last = history[history.length - 1];
  if (!last || last.ts > s.ts) return [next];
  return [...history.filter((p) => p.ts >= (bucket - 119) * 1000 && p.ts < bucket * 1000), next];
}

export type Signal = "tps" | "ttft" | "sessions" | "streams";
export function seriesFor(history: Reading[], key: Signal | "cost", seconds: number, id?: string) {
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
    const member = id ? p.members?.get(id) : null;
    const v = valid(
      id ? (key === "tps" || key === "streams" || key === "ttft" ? (member?.[key] ?? null) : null) : p[key],
    );
    if (v === null) {
      prev = null;
      continue;
    }
    if (prev === null || p.ts - prev > 2500) segments.push([]);
    const approx = key === "tps" && (member?.estimated ?? p.estimated);
    segments[segments.length - 1].push({ x: (p.ts - start) / (end - start), ts: p.ts, v, estimated: approx });
    prev = p.ts;
    sum += v;
    count++;
    max = Math.max(max, v);
    estimated ||= approx;
  }
  const unit = 10 ** Math.floor(Math.log10(max || 1));
  const ceiling = Math.max(key === "cost" ? unit : 1, Math.ceil(max / unit) * unit);
  const values = segments
    .flat()
    .map((p) => p.v)
    .sort((a, b) => a - b);
  return {
    segments,
    ceiling,
    count,
    avg: count ? sum / count : null,
    p95: count ? values[Math.ceil(count * 0.95) - 1] : null,
    max: count ? max : null,
    estimated,
  };
}

export type Trace = ReturnType<typeof seriesFor>;
export function nearestPoint(points: Trace["segments"][number], x: number) {
  if (!points.length) return -1;
  const target = clamp(x, 0, 1);
  return points.reduce(
    (best, p, i) => (Math.abs(p.x - target) < Math.abs(points[best].x - target) ? i : best),
    0,
  );
}
