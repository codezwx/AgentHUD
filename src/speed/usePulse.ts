import { useEffect, useState } from "react";
import type { SpeedHudSnapshot } from "./types";
import { IS_TAURI } from "./preview";

// Device selection can change mid-day. The peak is explicitly the largest
// aggregate observed by this HUD across views, not a historical model record.
interface Peak { day: string; value: number; estimated: boolean }
const storageKey = "agenthud-observed-peak-v1";

function load(): Peak | null {
  if (!IS_TAURI) return null;
  try {
    const p = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    if (p && Number.isFinite(p.value) && p.value > 0 && typeof p.estimated === "boolean") return p;
  } catch { /* storage disabled */ }
  return null;
}

export function usePulse(snapshot: SpeedHudSnapshot | null) {
  const [peak, setPeak] = useState(load);
  const [since, setSince] = useState(0);
  const [recordAt, setRecordAt] = useState(0);
  useEffect(() => {
    const s = snapshot;
    if (!s) { setSince(0); return; }
    const active = s.activeSessions > 0 || s.totalTps > 0 || s.activeStreams > 0;
    setSince(previous => active ? previous || s.ts : 0);
    const day = new Date(s.ts).toDateString();
    if (peak?.day === day && peak.value >= s.totalTps) return;
    if (peak?.day === day && peak.value > 0 && s.totalTps > peak.value) setRecordAt(s.ts);
    const next = {day, value:s.totalTps, estimated:s.estimated};
    setPeak(next);
    if (IS_TAURI) {
      try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* in-memory fallback */ }
    }
  }, [snapshot, peak]);
  const ts = snapshot?.ts ?? 0;
  return {
    peak,
    record: recordAt > 0 && ts >= recordAt && ts - recordAt < 3500,
    elapsed: since ? Math.max(0, Math.floor((ts - since) / 1000)) : 0,
  };
}
