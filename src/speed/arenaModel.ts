import { characterId, type CharacterId } from "./officeModel";
import { teams } from "./teams";
import { appearance, type Member } from "./roster";
import type { Reading } from "./monitorModel";
import { formatTpsCompact } from "./format";

export const metrics = ["tps", "ttft", "streams"] as const;
export type Metric = (typeof metrics)[number];
export const titles = {
  tps: ["吞吐", "Speed"],
  ttft: ["首字", "TTFT"],
  streams: ["并发", "Streams"],
};
export const units = { tps: "tok/s", ttft: "ms", streams: "" };
export function metricValue(n: number | null | undefined, estimated = false) {
  return n == null || !Number.isFinite(n)
    ? "—"
    : (estimated ? "≈" : "") + (Number.isInteger(n) && n < 10 ? String(n) : formatTpsCompact(n));
}
export function liveValue(model: Member | undefined, point: Reading | undefined, key: Metric) {
  if (!model) return null;
  if (key === "ttft") return point?.members?.get(model.id)?.ttft ?? null;
  return model[key];
}
export function leader(values: (number | null)[], key: Metric) {
  const [a, b] = values;
  if (a == null || b == null || a === b) return -1;
  return (key === "ttft" ? a < b : a > b) ? 0 : 1;
}
export function pickOpponent(pair: Member[], side: number, m: Member) {
  const next = pair.slice();
  const other = pair.findIndex((x) => x.id === m.id);
  if (other >= 0 && other !== side) {
    if (!pair[side]) return pair;
    next[other] = pair[side];
  }
  next[Math.min(side, pair.length)] = m;
  return next;
}
export function fillPair(pair: Member[], models: Member[]) {
  if (pair.length === 2) return pair;
  const fresh = models.filter((m) => !pair.some((p) => p.id === m.id));
  return fresh.length ? [...pair, ...fresh].slice(0, 2) : pair;
}
// Saturated plotting inks are keyed by artwork. Duplicate hues are separated
// by line pattern and an alternate shade, never by assigning another portrait.
const inks: Record<CharacterId, string> = {
  gpt: "#e5caff",
  deepseek: "#45caff",
  claude: "#ffa86e",
  gemini: "#f082ff",
  glm: "#ccd4ed",
  grok: "#ffd059",
  hunyuan: "#ff796e",
  jev: "#ff6cb4",
  kimi: "#a4afff",
  llama: "#b7e4fa",
  minimax: "#ff906f",
  mistral: "#ff9941",
  perplexity: "#33e6ca",
  qwen: "#8899ff",
  rwkv: "#af76ff",
  seed: "#54fbff",
  wenxin: "#6b9aff",
};
export function plotColors(entries: Member[]) {
  const used: string[] = [];
  return entries.map((m) => {
    const id = characterId(appearance(m)?.packId);
    const base = id ? inks[id] : "#88ffe0";
    const repeat = used.filter((c) => c === base).length;
    used.push(base);
    return {
      color: repeat % 2 && id ? teams[id].paint : base,
      dash: ["", "7 3", "2 4", "9 3 2 3"][repeat % 4],
    };
  });
}
export const themeNames = {
  space: ["深空蓝", "Deep space", "#5af8e3", "#429fff"],
  neon: ["赛博紫", "Neon", "#f29bff", "#a36aff"],
  pearl: ["白色机甲", "Pearl", "#83eaff", "#45b1ff"],
  amber: ["琥珀橙", "Amber", "#ffd06a", "#ff8633"],
  actor: ["角色联动", "Character", "#dfd0ff", "#a396fa"],
};
export type Theme = keyof typeof themeNames;
export function readTheme(): Theme {
  try {
    const t = localStorage.getItem("agenthud-monitor-theme");
    if (t && Object.prototype.hasOwnProperty.call(themeNames, t)) return t as Theme;
  } catch {}
  return "space";
}
