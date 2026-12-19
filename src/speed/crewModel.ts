import { memberId, type Member } from "./roster";
import { VENDORS } from "./vendors";

// Roster is speed-sorted. Preserve existing positions across samples and fill
// vacancies with newcomers before borrowing seats from the disappearing tail.
export function arrangeCrew(rows: Member[], previous: string[]) {
  const current = new Map(rows.map((row) => [row.id, row]));
  const seats = previous.slice(0, rows.length).map((id) => current.get(id));
  const assigned = new Set(seats);
  const waiting = rows.filter((row) => !assigned.has(row));
  let next = 0;
  const ordered = seats.map((row) => row ?? waiting[next++]);
  return ordered.concat(waiting.slice(next));
}

export function crewPage(count: number, size: number, anchor: number) {
  const pages = Math.max(1, Math.ceil(count / size));
  const page = Math.min(pages - 1, Math.max(0, Math.floor(anchor / size)));
  return { page, pages, start: page * size };
}

// Explicit idle preview only. Never feed these figures into the live snapshot or peak.
export function sampleCrew(seconds: number): Member[] {
  return VENDORS.map((vendor, i) => {
    const working = i % 6 !== 5;
    const tps = working
      ? Math.round(
          (65 + 26 * Math.sin(seconds * 0.63 + i * 2) + 19 * Math.cos(seconds * 0.4 - i) + (i % 3) * 10) * 10,
        ) / 10
      : 0;
    return {
      id: memberId("DEMO", vendor.en),
      name: vendor.en,
      vendor,
      source: "DEMO",
      tps,
      estimated: false,
      streams: working ? 1 + (i % 3) : 0,
      color: vendor.accent2,
      kind: (["read", "output", "edit", "search", "output", "active"] as const)[i % 6],
    };
  });
}
