import { usesLoginPeriod } from "../../agentQuota";
import { useI18n } from "../../i18n";
import type { CodexQuotaAnalysis } from "../../types";
import { formatDateTime } from "./format";
import { currentRowForKeyOf, type CockpitSample, type CockpitSeries } from "./model";

const hour = 3600000;
export function quotaPace(samples: CockpitSample[], now: number) {
  const last = samples[samples.length - 1];
  const reset = last?.resetAt;
  if (!last || !reset || !Number.isSafeInteger(reset) || reset <= now || !Number.isFinite(now) ||
      !Number.isSafeInteger(last.ts) || last.ts > now || now - last.ts >= hour / 4 ||
      !Number.isFinite(last.usedPct) || last.usedPct < 0 || last.usedPct >= 100) return null;
  let first = last, changes = 0, count = 1;
  for (let i = samples.length - 2; i >= 0; i--) {
    const p = samples[i];
    if (p.resetAt !== reset || !Number.isSafeInteger(p.ts) || p.ts >= first.ts || last.ts - p.ts > 6 * hour ||
        first.ts - p.ts > 1.5 * hour || !Number.isFinite(p.usedPct) || p.usedPct < 0 || p.usedPct > first.usedPct) break;
    if (p.usedPct < first.usedPct) changes++;
    first = p;
    count++;
  }
  const span = last.ts - first.ts;
  const spent = last.usedPct - first.usedPct;
  if (changes < 2 || span < hour / 2 || spent < 2) return null;
  const rate = spent * hour / span;
  const runOut = last.ts + (100 - last.usedPct) * hour / rate;
  // Do not put a precise time on long extrapolations or a forecast already in the past.
  if (runOut <= now) return null;
  const horizon = Math.min(reset, last.ts + 24 * hour);
  return { rate, count, minutes: Math.round(span / 60000),
    runOut: runOut < horizon ? Math.floor(runOut) : null, reset, reachesReset: reset === horizon };
}

export function QuotaPace({ series, windowKey, now, codex }: {
  series: CockpitSeries; windowKey: string; now: number; codex: CodexQuotaAnalysis | null;
}) {
  const { locale } = useI18n();
  if (!usesLoginPeriod(series.source)) return null;
  const current = currentRowForKeyOf(series, windowKey, now);
  if (!current) return null;
  if (series.source === "codex" && !codex?.windows.some(w => w.reset_at === current.resetAt &&
    w.observed_at === current.sampledAt && Math.abs(w.remaining_pct - current.remainingPct) < 0.001)) return null;
  const pace = quotaPace(series.windows.find(w => w.key === windowKey)?.samples ?? [], now);
  if (!pace) return null;
  const zh = locale === "zh";
  const timing = pace.runOut ? (zh ? "预计提前用尽 " : "May run out at ") + formatDateTime(pace.runOut)
    : pace.reachesReset ? (zh ? "预计可用至重置" : "Likely to last until reset")
      : (zh ? "按当前速度预计可用至采样后 24 小时" : "Likely to cover 24 hours from the reading");
  return <p className="db-set-note">
    <strong>{timing}</strong> · {zh ? "重置 " : "Reset "}{formatDateTime(pace.reset)} ·{" "}
    {zh ? "近 " + pace.minutes + " 分钟 " + pace.count + " 个样本，平均每小时消耗 " + pace.rate.toFixed(1) + " 个百分点，按此速度线性估算。"
      : pace.count + " samples over " + pace.minutes + " min. Linear estimate at " + pace.rate.toFixed(1) + " pp/hour."}
  </p>;
}
