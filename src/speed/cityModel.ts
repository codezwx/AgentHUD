import type { Member } from "./roster";

// Dock anchors use the same waterfront coordinates in all four paintings.
export const sites = [
  [768, 633],
  [155, 646],
  [1381, 646],
  [459, 621],
  [1077, 621],
] as const;

// Preserve each lease while speeds change. Fill empty addresses before opening
// another district. If one closes, move only its remaining tenants.
export function cityOrder(previous: string[], rows: Member[]) {
  const live = rows.filter((m) => m.tps > 0 || m.streams > 0 || m.taskActive);
  const ids = new Set(live.map((m) => m.id));
  const result = Array.from({ length: Math.ceil(ids.size / sites.length) * sites.length }, (_, i) => {
    const key = previous[i];
    return ids.delete(key) ? key : "";
  });
  const free = ids.values();
  for (let i = 0; i < result.length && ids.size; i++) {
    if (!result[i]) result[i] = free.next().value ?? "";
  }
  return result;
}

export function flowRate(tps: number) {
  return Number.isFinite(tps) && tps > 0 ? tps / (160 + tps) : 0;
}

export const weatherNames = {
  clear: ["晴空", "Clear"],
  rain: ["细雨", "Rain"],
  snow: ["飘雪", "Snow"],
};
export type Weather = keyof typeof weatherNames;
export const weatherKey = "agenthud-city-weather";
export function readWeather(): Weather {
  try {
    const value = localStorage.getItem(weatherKey);
    if (value === "rain" || value === "snow") return value;
  } catch {
    /* storage optional */
  }
  return "clear";
}
