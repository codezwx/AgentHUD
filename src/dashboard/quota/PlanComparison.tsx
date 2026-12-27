import { useEffect, useRef, useState } from "react";
import { AnalysisSelect } from "../AnalysisSelect";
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
  const [count, setCount] = useState(1);
  const [rows, setRows] = useState<{ month:string; usage:Usage | null }[]>([]);
  const generation = useRef(0);
  useEffect(() => () => { generation.current++; }, []);
  if (!sources.length) return null;
  const check = async () => {
    const id = ++generation.current;
    setBusy(true);
    setRows([]);
    // Read one closed month at a time. Stop queuing work once the card closes.
    for (const key of count === 1 ? [period] : months.slice(0,count)) {
      const [year, month] = key.split("-").map(Number);
      const usage = await invoke<Usage>("subscription_month", { source, year, month }).catch(() => null);
      if (generation.current !== id) return;
      setRows(previous => [...previous, { month:key, usage }]);
    }
    setBusy(false);
  };
  const zh = locale === "zh";
  const results = rows.map(row => ({...row, value:row.usage && comparePlans(plans,source,row.usage)} as const));
  const peak = Math.max(0.01,...results.map(({value}) => value && typeof value !== "string" ? value.estimated : 0));
  return <section className="db-plan-compare">
    <div className="db-ranking__filters">
      <AnalysisSelect disabled={busy} name={t.source} value={source}
        options={sources.map(value => ({value, label:sourceLabel(value)}))}
        onChange={value => { setSource(value as Plan["source"]); setRows([]); }} />
      <AnalysisSelect disabled={busy} name={zh ? "趋势范围" : "Trend range"} value={String(count)}
        options={[{value:"1", label:zh ? "单月" : "Single month"}, ...[3,6,12].map(n => ({
          value:String(n), label:zh ? "近 " + n + " 个完整月" : "Last " + n + " closed months",
        }))]}
        onChange={value => { setCount(Number(value)); setRows([]); }} />
      {count === 1 && <AnalysisSelect disabled={busy} name={t.month} value={period}
        options={months.map(value => ({value, label:value}))}
        onChange={value => { setPeriod(value); setRows([]); }} />}
      <button className="db-btn" type="button" disabled={busy} onClick={() => void check()}>
        {busy ? t.busy + " " + rows.length + "/" + count : t.compare}
      </button>
      {busy && <button className="db-linkbtn" type="button" onClick={() => {
        generation.current++; setBusy(false); setRows([]);
      }}>{zh ? "停止" : "Stop"}</button>}
    </div>
    <p className="db-set-note">{t.note}</p>
    <div role="status">
      {results.map(({month,usage,value}) => <div className="db-plan-compare__row" key={month}>
        <strong>{month}</strong>
        {usage && <span>{usage.active_days} {t.days} · {usage.requests} {t.requests}</span>}
        {!value ? <span>{t.error}</span> : typeof value === "string" ? <span>{t[value]}</span> : <>
          <span>{t.price} <b>{formatCost(value.monthly,value.currency)}</b></span>
          <span>{t.estimate} <b>{formatCost(value.estimated,value.currency)}</b></span>
          {value.ratio != null && <span>{t.factor} <b>{value.ratio.toFixed(2)}×</b></span>}
          {count > 1 ? <div className="db-plan-compare__track" title={t.estimate}>
            <i style={{ width:(100*value.estimated/peak)+"%" }} />
          </div> : value.ratio != null && <p>{value.ratio < 1 ? t.low : t.high}</p>}
        </>}
      </div>)}
    </div>
  </section>;
}
