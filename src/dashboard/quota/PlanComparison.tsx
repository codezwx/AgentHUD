import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../../i18n";
import { formatCost } from "../../format";
import { sourceLabel } from "../logs/model";
import type { Plan } from "./SubscriptionBook";

type Usage = { requests: number; active_days: number; missing: number; usd: number; cny: number };
export function closedMonths(now: number) {
  const date = new Date(now);
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(date.getFullYear(), date.getMonth() - 1 - i, 1);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
  });
}
export function comparePlans(plans: Plan[], source: string, usage: Usage) {
  const matches = plans.filter(p => source && p.source === source);
  if (!matches.length || !usage.requests) return "none";
  if (usage.missing) return "partial";
  const currency = matches[0].currency;
  if (matches.some(p => p.currency !== currency)) return "mixed";
  const monthly = matches.reduce((sum, p) => sum + p.cents * (p.annual ? 1 : 12), 0) / 1200;
  const estimated = usage[currency];
  if (!Number.isFinite(estimated) || estimated < 0) return "partial";
  return { currency, estimated, monthly, ratio: monthly ? estimated / monthly : null };
}

const labels = {
  zh: { compare: "对照已结束月份", source: "用量来源", month: "对照月份", empty: "未查询", busy: "查询中…",
    note: "按来源汇总本机所有账号和项目，可能包含其他付费渠道。用当前价格表、汇率和订阅月均价对照，仅供复盘。索引可能不全，无法推算实际账单或节省金额。",
    none: "本月无本机记录", mixed: "同一来源使用不同币种，无法合并", partial: "缺少定价，请先补齐模型价格",
    error: "查询失败，请检查本机索引后重试。", days: "个活跃日", requests: "次请求", price: "订阅月均", estimate: "API 参考价",
    low: "可再对照几个月，续费前检查使用频率和套餐权益。", high: "建议结合额度重置和使用高峰核对套餐容量。", factor: "参考价 / 月均" },
  en: { compare: "Compare closed month", source: "Source", month: "Month", empty: "No comparison", busy: "Checking…",
    note: "Includes all local accounts and projects for this source, possibly other billing channels. Uses current prices, exchange rate and monthly average. Local records may be incomplete. No actual bill or savings can be inferred.",
    none: "No local records this month", mixed: "Different plan currencies for this source", partial: "Fill in missing model prices first",
    error: "Could not read the local index. Try again.", days: "active days", requests: "requests", price: "Monthly plan average", estimate: "API estimate",
    low: "Check other months, usage frequency and included features before renewal.", high: "Check quota resets and peak usage against plan capacity.", factor: "Estimate / average" },
};

export function PlanComparison({ plans, now }: { plans: Plan[]; now: number }) {
  const { locale } = useI18n();
  const t = labels[locale];
  const sources = [...new Set(plans.map(p => p.source).filter(Boolean))];
  const months = closedMonths(now);
  const [source, setSource] = useState(sources[0]);
  const [period, setPeriod] = useState(months[0]);
  const [busy, setBusy] = useState(false);
  const [usage, setUsage] = useState<Usage | null>();
  if (!sources.length) return null;
  const check = async () => {
    setBusy(true);
    setUsage(undefined);
    const [year, month] = period.split("-").map(Number);
    try { setUsage(await invoke<Usage>("subscription_month", { source, year, month })); }
    catch { setUsage(null); }
    finally { setBusy(false); }
  };
  const result = usage && comparePlans(plans, source, usage);
  return <div>
    <div className="db-ranking__filters">
      <select disabled={busy} aria-label={t.source} value={source}
        onChange={e => { setSource(e.target.value as Plan["source"]); setUsage(undefined); }}>
        {sources.map(s => <option key={s} value={s}>{sourceLabel(s)}</option>)}
      </select>
      <select disabled={busy} aria-label={t.month} value={period}
        onChange={e => { setPeriod(e.target.value); setUsage(undefined); }}>
        {months.map(m => <option key={m}>{m}</option>)}
      </select>
      <button className="db-btn" type="button" disabled={busy} onClick={() => void check()}>{busy ? t.busy : t.compare}</button>
    </div>
    <div role="status">
      {usage === null ? t.error : usage && result && <>
        {usage.active_days} {t.days} · {usage.requests} {t.requests} ·{" "}
        {typeof result === "string" ? t[result] : <>
          {t.price} {formatCost(result.monthly, result.currency)} · {t.estimate} {formatCost(result.estimated, result.currency)}
          {result.ratio != null && <> · {t.factor} {result.ratio.toFixed(2)}×
            <p>{result.ratio < 1 ? t.low : t.high}</p></>}
        </>}
      </>}
    </div>
    <p className="db-set-note">{t.note}</p>
  </div>;
}
