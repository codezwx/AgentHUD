import type { Member } from "./roster";
import type { Reading } from "./monitorModel";
import { seriesFor } from "./monitorModel";
import { formatTpsCompact } from "./format";

// Five equal intervals. Use the selected window's peak as a hold so the
// markings don't pump whenever throughput dips below a range boundary.
export function rangeFor(value: number) {
  if (!Number.isFinite(value) || value <= 10) return 10;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  return ([1, 2, 3, 5, 10].find((step) => step * magnitude >= value) ?? 10) * magnitude;
}
export function dialLabel(value: number) {
  if (value < 1000) return String(Math.round(value));
  return formatTpsCompact(value).replace(/\.0+(?=[kM])/, "");
}
export function gaugeTrace(series: Reading[], seconds: number) {
  const trace = seriesFor(series, "tps", seconds);
  const top = trace.max ?? 0;
  const peakEstimated = trace.segments.some((group) => group.some((p) => p.v === top && p.estimated));
  const lines = trace.segments.map((group) =>
    group.map((p) => [Math.round(p.x * 156), Math.round(24 * (1 - p.v / Math.max(0.01, top)))]),
  );
  return { lines, peak: trace.max, peakEstimated };
}
export function runningMembers(rows: Member[]) {
  return rows.filter((m) => m.tps > 0 || m.streams > 0 || m.taskActive);
}
export function gaugeChoice(rows: Member[], fixed: string, following: string) {
  return rows.find((m) => m.id === fixed) ?? rows.find((m) => m.id === following) ?? rows[0];
}
export const dialPref = "agenthud-speed-dial-v1";
export function readDial() {
  try {
    const data = JSON.parse(localStorage.getItem(dialPref) ?? "{}");
    return { solo: data.solo === true, seconds: data.seconds === 120 ? 120 : 30 };
  } catch {
    return { solo: false, seconds: 30 };
  }
}
