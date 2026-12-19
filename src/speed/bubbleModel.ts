import { memberId, roster, type Member } from "./roster";
import type { SpeedHudSnapshot, WorkKind } from "./types";
import { characterId } from "./officeModel";
import { resolveVendor, type VendorDef } from "./vendors";

export type BubbleKind = WorkKind | "offline";
export type BubbleStep = { at: number; kind: BubbleKind };
export function bubbleStatus(
  snapshot: SpeedHudSnapshot | null,
  vendors: VendorDef[],
  vendor: VendorDef,
  pinned: boolean,
) {
  const rows = roster(snapshot, vendors);
  const row =
    rows.find((m) => m.vendor?.id === vendor.id) ?? (!pinned && vendor.id === "agent" ? rows[0] : undefined);
  const kind: BubbleKind = !snapshot
    ? "offline"
    : (row?.kind ??
      (!pinned &&
      !rows.length &&
      (snapshot.activeSessions > 0 || snapshot.activeStreams > 0 || snapshot.totalTps > 0)
        ? "active"
        : "idle"));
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
  vendor: VendorDef,
  vendors: VendorDef[],
  files: boolean,
) {
  const row = member?.id ?? lastRow;
  const matches = (e: { source: string; model: string; at: number }) =>
    !!s &&
    s.ts >= e.at &&
    s.ts - e.at < 4100 &&
    (row ? row === memberId(e.source, e.model) : resolveVendor(e.model, null, vendors)?.id === vendor.id);
  const check = s?.cues?.find((e) => e.result && matches(e));
  const file = files && s?.cues?.find((e) => e.file && matches(e) && member?.kind === e.kind)?.file;
  const dispatch = s?.delegations?.find((e) => e.target && matches(e));
  const other = dispatch?.target ? resolveVendor(dispatch.target, null, vendors) : null;
  const receiver = other && other.id !== vendor.id ? characterId(other.packId) : null;
  return { check, file, receiver, other };
}

export function bubbleIntensity(member?: Member) {
  if (!member || member.kind === "idle" || member.kind === "recent") return 0;
  return Math.min(1, Math.max(0, member.tps) / 160 + Math.max(0, member.streams - 1) * 0.17);
}
