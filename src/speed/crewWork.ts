import { memberId, type Member } from "./roster";
import type { Delegation, SpeedHudSnapshot } from "./types";

export type WorkNotice =
  | { kind: "dispatch"; actor: string; target?: string; at: number }
  | { kind: "record"; actor: string; value: number; estimated: boolean; at: number };

export function workingSeats(rows: Member[]) {
  return rows.flatMap((m, i) =>
    m.streams > 0 || m.taskActive || !["idle", "active", "recent", "output"].includes(m.kind) ? [i] : [],
  );
}

export function localDelegations(s: SpeedHudSnapshot | null) {
  // Older clients only exposed the current tool. Never infer the recipient from rank.
  return s?.delegations ?? s?.actions?.filter((a) => a.kind === "delegate") ?? [];
}

export class WorkTracker {
  private peaks = new Map<string, number>();
  private delivered = new Map<string, number>();
  private day = "";
  private last = 0;
  private nextRecord = 0;
  private pending: WorkNotice[] = [];

  sample(time: number, members: Member[], dispatches: Delegation[], seats: Member[], busy: boolean) {
    const day = new Date(time).toDateString();
    if (day !== this.day || time < this.last) {
      this.day = day;
      this.peaks.clear();
      this.delivered.clear();
      this.nextRecord = 0;
      this.pending = [];
    }
    this.last = time;
    for (const [key, at] of this.delivered) if (time - at > 6000) this.delivered.delete(key);
    const visible = new Set(seats.map((m) => m.id));
    this.pending = this.pending.filter((n) => time - n.at <= 6000 && visible.has(n.actor));
    for (const d of dispatches) {
      const actor = memberId(d.source, d.model);
      const key = actor + ":" + d.at;
      if (time < d.at || time - d.at > 6000 || this.delivered.has(key)) continue;
      const target = d.target ? memberId(d.source, d.target) : undefined;
      // Give the next local tail scan time to resolve a short-lived spawn.
      if ((!target || !visible.has(target)) && time - d.at < 2200 && visible.has(actor)) continue;
      this.delivered.set(key, d.at);
      if (!visible.has(actor)) continue;
      if (!this.pending.some((e) => e.kind === "dispatch" && e.actor === actor))
        this.pending.push({
          kind: "dispatch",
          actor,
          target: target !== actor ? target : undefined,
          at: d.at,
        });
    }
    let best: Extract<WorkNotice, { kind: "record" }> | undefined;
    for (const m of members) {
      if (!Number.isFinite(m.tps) || m.tps <= 0) continue;
      const previous = this.peaks.get(m.id);
      if (previous !== undefined && m.tps <= previous) continue;
      this.peaks.set(m.id, m.tps);
      if (!previous || !visible.has(m.id) || time < this.nextRecord) continue;
      if (!best || m.tps > best.value)
        best = { kind: "record", actor: m.id, value: m.tps, estimated: m.estimated, at: time };
    }
    if (best) {
      this.pending = this.pending.filter((e) => e.kind !== "record");
      this.pending.push(best);
    }
    if (busy) return;
    const next = this.pending.findIndex((n) => n.kind === "dispatch");
    const notice = this.pending.splice(Math.max(next, 0), 1)[0];
    if (notice?.kind === "record") this.nextRecord = time + 12000;
    return notice;
  }
}

// Local rehearsal uses the same observations and event tracker as live work.
export function rehearseCrew(rows: Member[], elapsed: number, now: number) {
  const phase = elapsed % 20000;
  const from = rows[0],
    to = rows[1];
  const cast = rows.map((m, i) => {
    const receiving = i === 1 && phase >= 8000;
    const sent = i === 0 && phase >= 3100 && phase < 7300;
    const working = i !== 2 || phase >= 12500;
    return {
      ...m,
      taskActive: working,
      streams: working && !sent ? 1 + (i % 2) : 0,
      tps:
        !working || sent
          ? 0
          : receiving
            ? 143 + Math.floor(elapsed / 20000) * 4
            : i === 0
              ? 91
              : Math.max(12, 62 - i * 3),
      estimated: false,
      kind: !working ? ("recent" as const) : sent ? ("delegate" as const) : ("output" as const),
    };
  });
  const dispatches: Delegation[] =
    from && to && phase >= 3100 && phase < 8500
      ? [{ source: from.source, model: from.name, target: to.name, at: now - phase + 3100 }]
      : [];
  return { cast, dispatches };
}
