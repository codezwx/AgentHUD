import { customLook } from "./outfit";
import type { SpeedCharacterPack, SpeedDevice, SpeedHudSnapshot, WorkKind } from "./types";
import { packMatchesVendor, resolveVendor, type VendorDef } from "./vendors";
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
  /** Optional artwork only. Never use it for grouping, ranking or work events. */
  artwork?: VendorDef;
  kind: WorkKind;
  tps: number;
  estimated: boolean;
  streams: number;
  color: string;
}

export function isWorking(m: Member) {
  return m.tps > 0 || m.streams > 0 || !!m.taskActive;
}

export function snapshotActive(s: SpeedHudSnapshot | null) {
  return (
    !!s &&
    (s.totalTps > 0 ||
      s.activeSessions > 0 ||
      s.activeStreams > 0 ||
      !!s.models?.some((m) => m.tps > 0 || m.streams > 0) ||
      !!s.actions?.some((a) => a.kind !== "idle" && a.kind !== "recent"))
  );
}

export function appearance(m: Pick<Member, "vendor" | "artwork">) {
  return m.artwork ?? m.vendor;
}

export function officePack(m: Member, packs: SpeedCharacterPack[], useSavedLook = true) {
  const vendor = appearance(m);
  if (!vendor) return undefined;
  const override = useSavedLook ? customLook(vendor.packId, packs) : undefined;
  return override ?? packs.find(p => p.id === vendor.packId) ?? packs.find(p => packMatchesVendor(p, vendor));
}

// A single performer can wear the user's chosen skin. In a group the distinct
// identities must remain recognizable, including the two sides of a race.
export function dressSolo(rows: Member[], favorite?: VendorDef) {
  if (!favorite || rows.length !== 1) return rows;
  return [{ ...rows[0], artwork: favorite }];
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
      if (prior.streams) prior.kind = "output";
      else if (prior.tps > 0) prior.kind = "recent";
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
    row.taskActive = a.kind !== "recent" && a.kind !== "idle";
    row.kind = row.taskActive ? a.kind : row.streams > 0 ? "output" : row.tps > 0 ? "recent" : a.kind;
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
