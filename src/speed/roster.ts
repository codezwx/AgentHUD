import type { SpeedDevice, SpeedHudSnapshot, WorkKind } from "./types";
import { resolveVendor, type VendorDef } from "./vendors";
import { modelDisplayName } from "./format";

const verbs: Record<WorkKind, [string, string]> = {
  read: ["阅读文件", "Reading"],
  edit: ["编辑文件", "Editing"],
  search: ["检索中", "Searching"],
  delegate: ["派出助手", "Delegating"],
  shell: ["执行命令", "Terminal"],
  tool: ["调用工具", "Using tool"],
  active: ["工作中", "Working"],
  output: ["输出中", "Streaming"],
  idle: ["休息中", "Resting"],
  recent: ["近期输出", "Recent"],
};
export const actionLabel = (kind: WorkKind, zh: boolean) => verbs[kind][zh ? 0 : 1];

export const memberId = (source: string, model: string) => JSON.stringify([source, model.toLowerCase()]);

export interface Member {
  taskActive?: boolean;
  helpers?: number;
  id: string;
  name: string;
  source: string;
  vendor: VendorDef | null;
  kind: WorkKind;
  tps: number;
  estimated: boolean;
  streams: number;
  color: string;
}

export function roster(s: SpeedHudSnapshot | null, vendors: VendorDef[], room?: SpeedDevice): Member[] {
  if (room && !room.included) return [];
  const rows = new Map<string, Member>();
  function add(
    source: string,
    model: string,
    tps: number,
    estimated: boolean,
    streams: number,
    kind: WorkKind,
    provider?: string,
  ) {
    const id = memberId(source, model);
    const vendor = resolveVendor(model, provider, vendors) ?? resolveVendor(source, null, vendors);
    const prior = rows.get(id);
    if (prior) {
      prior.tps += tps;
      prior.estimated ||= estimated;
      prior.streams += streams;
      if (streams) prior.kind = "output";
      return;
    }
    rows.set(id, {
      id,
      name: modelDisplayName(model || source),
      source,
      vendor,
      kind,
      tps,
      estimated,
      streams,
      color: vendor?.accent2 ?? "#86dfee",
    });
  }
  for (const m of (room ? room.models : s?.models) ?? []) {
    add(
      m.source,
      m.modelId,
      m.tps,
      m.estimated,
      m.streams,
      m.streams ? "output" : m.tps > 0 ? "recent" : "active",
      "provider" in m && typeof m.provider === "string" ? m.provider : undefined,
    );
  }
  for (const a of [...(room && !room.local ? [] : (s?.actions ?? []))].reverse()) {
    const id = memberId(a.source, a.model);
    if (!rows.has(id)) add(a.source, a.model, 0, false, 0, a.kind);
    const row = rows.get(id)!;
    row.kind = a.kind;
    row.taskActive = a.kind !== "recent" && a.kind !== "idle";
    if (a.kind === "delegate") row.helpers = (row.helpers ?? 0) + 1;
  }
  return [...rows.values()].sort((a, b) => b.tps - a.tps || a.id.localeCompare(b.id));
}

export function raceRows(s: SpeedHudSnapshot | null, rows: Member[], devices: boolean) {
  return (devices ? (s?.network?.devices ?? []).filter((d) => d.included) : rows)
    .filter((r) => Number.isFinite(r.tps) && r.tps > 0)
    .sort((a, b) => b.tps - a.tps || a.id.localeCompare(b.id));
}

export function slots<T extends Member>(rows: T[], previous: string[]) {
  const seats = previous.map((id) => rows.find((r) => r.id === id));
  for (const row of rows) {
    if (seats.includes(row)) continue;
    const index = seats.indexOf(undefined);
    if (index >= 0) seats[index] = row;
  }
  return seats;
}
