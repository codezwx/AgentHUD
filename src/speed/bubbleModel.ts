import { isWorking, memberId, roster, snapshotActive, type Member } from "./roster";
import type { SpeedHudSnapshot, WorkKind } from "./types";
import { characterId } from "./officeModel";
import { resolveVendor, type VendorDef } from "./vendors";

export type BubbleKind = WorkKind | "offline";
export type BubbleStep = { at: number; kind: BubbleKind };
export function bubbleStatus(snapshot: SpeedHudSnapshot | null, vendors: VendorDef[]) {
  const rows = roster(snapshot, vendors);
  // Roster is sorted by throughput. A live output beats an older window
  // sample. Without samples use the latest tool action, then a waiting stream.
  const latest = snapshot?.actions?.find((a) => a.kind !== "idle" && a.kind !== "recent");
  const latestId = latest && memberId(latest.source, latest.model);
  const row =
    rows.find((m) => m.tps > 0 && m.streams > 0) ??
    rows.find((m) => m.tps > 0) ??
    rows.find((m) => m.id === latestId) ??
    rows.find(isWorking);
  const kind: BubbleKind = !snapshot
    ? "offline"
    : (row?.kind ?? (snapshotActive(snapshot) ? "active" : "idle"));
  return { row, kind };
}

// Only the timestamps and types of changes observed on this character. Never keep
// paths, commands, tool arguments or account names in the floating window.
export function observeStep(prev: BubbleStep[], kind: BubbleKind, at: number) {
  if (!at || kind === "offline") return prev.length ? [] : prev;
  if (prev.length && prev[0].at <= at) {
    if (prev[0].kind === kind) return prev;
    return [{ kind, at }, ...prev.slice(0, 2)];
  }
  return [{ kind, at }];
}
export function elapsedText(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return seconds >= 3600
    ? Math.floor(seconds / 3600) + "h " + Math.floor((seconds % 3600) / 60) + "m"
    : Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

export type RateSample = { at: number; value: number };
export function observeRate(prev: RateSample[], at: number, value: number | undefined) {
  if (!at || value == null || value < 0 || !Number.isFinite(value)) return prev.length ? [] : prev;
  const last = prev[prev.length - 1];
  const sample = { at, value };
  if (!last || at < last.at || at - last.at > 2000) return [sample];
  return [...prev.filter((p) => p.at < at && at - p.at <= 8000).slice(-15), sample];
}

export function bubbleContext(
  s: SpeedHudSnapshot | null,
  member: Member | undefined,
  lastRow: string | undefined,
  vendors: VendorDef[],
  files: boolean,
) {
  const row = member?.id ?? lastRow;
  const matches = (e: { source: string; model: string; at: number }) =>
    !!s && s.ts >= e.at && s.ts - e.at < 4100 && row === memberId(e.source, e.model);
  const check = s?.cues?.find((e) => e.result && matches(e));
  const file = files && s?.cues?.find((e) => e.file && matches(e) && member?.kind === e.kind)?.file;
  const dispatch = s?.delegations?.find((e) => e.target && matches(e));
  const other = dispatch?.target ? resolveVendor(dispatch.target, null, vendors) : null;
  const sender = member?.vendor ?? (dispatch && resolveVendor(dispatch.model, null, vendors));
  const receiver = other && other.id !== sender?.id ? characterId(other.packId) : null;
  return { check, file, receiver, other };
}

export function bubbleIntensity(member?: Member) {
  if (!member || member.kind === "idle") return 0;
  return Math.min(1, Math.max(0, member.tps) / 160 + Math.max(0, member.streams - 1) * 0.17);
}
