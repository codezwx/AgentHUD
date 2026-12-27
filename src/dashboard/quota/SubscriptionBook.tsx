import { useEffect, useState } from "react";
import { AnalysisSelect } from "../AnalysisSelect";
import { invoke } from "@tauri-apps/api/core";
import { formatCost } from "../../format";
import { useI18n } from "../../i18n";
import type { Currency, RequestLogSource } from "../../types";
import { LOG_SOURCES, sourceLabel } from "../logs/model";
import { PlanComparison } from "./PlanComparison";
import { sourceLabelOf, type CockpitSeries } from "./model";
import "./subscriptionBook.css";

const labels = {
  zh: { title: "我的订阅", add: "添加订阅", monthly: "月付", annual: "年付", totals: "月均 / 年合计",
    renewal: "下次续费", due: "3 天内续费", overdue: "日期已过，请核对", label: "套餐名称", source: "本机用量来源",
    amount: "每期实付", unit: "币种", cycle: "周期", other: "不关联", edit: "编辑", remove: "删除",
    confirm: "确认删除", cancel: "取消", save: "保存", reminder: "提前 3 天提醒",
    help: "仅维护本地记录，操作不会扣款或变更服务商套餐。暂停和取消后不再提醒或计入预计费用。最多 128 项，提醒需保持应用运行。",
    renew: "已续费", pause: "暂停", resume: "恢复", stop: "标记取消", paused: "已暂停", cancelled: "已取消",
    history: "历史记录", before: "编辑前", yes: "确认记录", active: "使用中",
    error: "订阅读取或保存失败，请核对输入和本地配置。", retry: "重读" },
  en: { title: "My subscriptions", add: "Add plan", monthly: "Monthly", annual: "Yearly", totals: "Monthly average / year",
    renewal: "Next renewal", due: "Due within 3 days", overdue: "Past date · review", label: "Plan name", source: "Local usage source",
    amount: "Paid per cycle", unit: "Currency", cycle: "Cycle", other: "Unlinked", edit: "Edit", remove: "Remove",
    confirm: "Confirm removal", cancel: "Cancel", save: "Save", reminder: "Remind 3 days ahead",
    help: "Local records only. No payments or provider changes. Paused and cancelled plans exclude reminders and forecasts. Up to 128 plans. Keep AgentHUD running for reminders.",
    renew: "Renewed", pause: "Pause", resume: "Resume", stop: "Mark cancelled", paused: "Paused", cancelled: "Cancelled",
    history: "History", before: "Before edit", yes: "Confirm record", active: "Active",
    error: "Could not load or save plans. Check your input and local settings.", retry: "Reload" },
};
type Action = "renew" | "pause" | "cancel" | "resume";
type Change = Pick<Plan,"renewal" | "label" | "currency" | "cents" | "annual"> & { action: Action | "edit"; date: string };
export type Plan = {
  status?: "active" | "paused" | "cancelled"; history?: Change[]; anchor?: number | null;
  id: string; label: string; currency: Currency; annual: boolean; cents: number;
  source: RequestLogSource | ""; renewal: string; remind: boolean;
};
export const activePlan = (p: Plan) => !p.status || p.status === "active";
export function nextDate(plan: Plan) {
  const [year, month, day] = plan.renewal.split("-").map(Number);
  const next = new Date(Date.UTC(year, month + (plan.annual ? 11 : 0), 1));
  const last = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth()+1, 0)).getUTCDate();
  next.setUTCDate(Math.min(plan.anchor ?? day, last));
  return next.toISOString().slice(0, 10);
}

export function renewalDays(renewal: string, now: number) {
  const d = new Date(now);
  return (Date.parse(renewal + "T00:00:00Z") - Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000;
}

export function renewalSummary(plans: Plan[], now: number) {
  const upcoming = new Map<Currency, number>();
  let overdue = 0, due = 0;
  for (const p of plans) {
    const days = renewalDays(p.renewal, now);
    if (days < 0) { overdue++; continue; }
    if (days <= 3) due++;
    if (days < 30) upcoming.set(p.currency, (upcoming.get(p.currency) ?? 0) + p.cents);
  }
  return { overdue, due, upcoming: [...upcoming] };
}

export function planTotals(plans: Plan[]) {
  const totals = new Map<Currency, number>();
  for (const plan of plans) totals.set(plan.currency,
    (totals.get(plan.currency) ?? 0) + plan.cents * (plan.annual ? 1 : 12));
  return [...totals].map(([currency, cents]) => ({
    currency, monthly: cents / 1200, yearly: cents / 100,
  }));
}

export function parseCents(text: string) {
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(text.trim())) return null;
  const [whole, fraction = ""] = text.trim().split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

type Reading = Pick<CockpitSeries, "source" | "plan">;
export function suggestedPlans(series: Reading[], plans: Plan[]) {
  const known = new Set(plans.map(p => p.label.trim().toLowerCase()));
  const options: Pick<Plan, "source" | "label">[] = [];
  for (const reading of series) {
    const name = reading.plan?.trim().replace(/\s+/g," ");
    if (!name || /^(unknown|n\/a|none|未知|—|-)$/i.test(name)) continue;
    const brand = sourceLabelOf(reading.source);
    const label = (name.toLowerCase().startsWith(brand.toLowerCase()) ? name : brand + " " + name).slice(0,48);
    if (known.has(label.toLowerCase())) continue;
    known.add(label.toLowerCase());
    const source = LOG_SOURCES.find(id => id === reading.source || (reading.source === "minimax" && id === "minimaxcode") ||
      (reading.source === "opencodego" && id === "opencode")) ?? "";
    options.push({ label, source });
  }
  return options;
}

export function SubscriptionBook({ now, series = [] }: { now: number; series?: Reading[] }) {
  const { locale } = useI18n();
  const t = labels[locale];
  const [plans, setPlans] = useState<Plan[]>();
  const [edit, setEdit] = useState<Plan | null>(null);
  const [amount, setAmount] = useState("");
  const [remove, setRemove] = useState("");
  const [pending, setPending] = useState<{id:string; action:Action}>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let live = true;
    invoke<Plan[]>("local_subscriptions").then(p => {
      if (live) { setPlans(p); setError(false); }
    }, () => { if (live) setError(true); });
    return () => { live = false; };
  }, [reload]);
  const start = (p?: Plan, suggestion?: Pick<Plan,"source"|"label">) => {
    setEdit(p ?? { id: "", label: "", currency: locale === "zh" ? "cny" : "usd", annual: false,
      cents: 0, source: "", renewal: "", remind: false, ...suggestion });
    setPending(undefined);
    setAmount(p ? (p.cents / 100).toFixed(2) : "");
    setRemove("");
  };
  const save = async (plan: Plan | null, remove: string | null, action?: Action) => {
    setBusy(true);
    try {
      const saved = action && plan
        ? await invoke<Plan[]>("subscription_action", { id:plan.id, expected:plan.renewal, action, english:locale === "en" })
        : await invoke<Plan[]>("edit_subscription", { plan, remove, english: locale === "en" });
      if (!Array.isArray(saved)) throw new Error("Invalid subscription update");
      setPending(undefined);
      setPlans(saved); setError(false); setEdit(null); setRemove("");
    } catch { setError(true); }
    finally { setBusy(false); }
  };
  const cents = parseCents(amount);
  const sorted = [...plans ?? []].sort((a, b) => Number(activePlan(b))-Number(activePlan(a)) || a.renewal.localeCompare(b.renewal));
  const active = sorted.filter(activePlan);
  const summary = renewalSummary(active, now);
  const suggestions = plans && plans.length < 128 ? suggestedPlans(series, plans) : [];
  const actions = { renew:t.renew, cancel:t.stop, pause:t.pause, resume:t.resume, edit:t.before };
  return <details className="db-plans db-analysis-fold">
    <summary>{t.title} · {sorted.length}
      {active.length < sorted.length && <span> · {t.active} {active.length}</span>}
      {suggestions.length > 0 && <span> · {locale === "zh" ? "可添加套餐" : "Detected plans"} {suggestions.length}</span>}
      {summary.overdue > 0 && <strong data-due="past">{locale === "zh" ? "待核对" : "Past due"} · {summary.overdue}</strong>}
      {summary.due > 0 && <strong data-due="soon">{t.due} · {summary.due}</strong>}
    </summary>
    {summary.upcoming.length > 0 && <p className="num">
      {locale === "zh" ? "未来 30 天（含今天，每项仅计下次续费）" : "Next renewal per plan in 30 days including today"}
      {summary.upcoming.map(([currency, cents]) => <b key={currency}> · {formatCost(cents / 100, currency)}</b>)}
    </p>}
    <p className="db-set-note">{t.help}</p>
    {!edit && suggestions.length > 0 && <div className="db-plans__suggest">
      <span>{locale === "zh" ? "从本机额度记录添加" : "From local quota history"}</span>
      {suggestions.map(p => <button key={p.label} type="button" disabled={busy} className="db-btn"
        onClick={() => start(undefined,p)}>+ {p.label}</button>)}
    </div>}
    {error && <p role="alert">{t.error} {!plans && <button type="button" className="db-btn" onClick={() => setReload(r => r+1)}>{t.retry}</button>}</p>}
    {planTotals(active).map(row => <p key={row.currency} className="num">{t.totals} · {formatCost(row.monthly, row.currency)} / {formatCost(row.yearly, row.currency)}</p>)}
    {sorted.map(p => {
      const days = renewalDays(p.renewal, now);
      const options: Action[] = activePlan(p) ? ["renew","pause","cancel"] : p.status === "paused" ? ["resume","cancel"] : ["resume"];
      const action = pending?.id === p.id ? pending.action : undefined;
      return <div className="db-plans__row" key={p.id}>
        <b>{p.label}</b>
        {p.source && <span>{sourceLabel(p.source)}</span>}
        <span>{formatCost(p.cents / 100, p.currency)} · {p.annual ? t.annual : t.monthly}</span>
        {!activePlan(p) ? <span>{p.status === "paused" ? t.paused : t.cancelled}</span> :
          <span data-due={days < 0 ? "past" : days <= 3 ? "soon" : undefined}>{p.renewal} {days < 0 ? t.overdue :
            days === 0 ? (locale === "zh" ? "今天续费" : "Due today") : days <= 3 ? t.due : ""} {p.remind && " · " + t.reminder}</span>}
        {!edit && (action ? <div>
          <span>{actions[action]} · {p.renewal}{action === "renew" && " → " + nextDate(p)}</span>
          <button type="button" className="db-btn" disabled={busy} onClick={() => void save(p,null,action)}>{t.yes}</button>
          <button type="button" className="db-linkbtn" disabled={busy} onClick={() => setPending(undefined)}>{t.cancel}</button>
        </div> : <div>
          {remove !== p.id && options.map(kind => <button type="button" className="db-linkbtn" key={kind}
            disabled={busy || (kind === "renew" && nextDate(p) > "2200-12-31")}
            onClick={() => { setRemove(""); setPending({id:p.id,action:kind}); }}>{actions[kind]}</button>)}
          <button type="button" className="db-linkbtn" disabled={busy} onClick={() => remove === p.id ? setRemove("") : start(p)}>
            {remove === p.id ? t.cancel : t.edit}</button>
          <button type="button" className="db-linkbtn" disabled={busy} onClick={() => remove === p.id ? void save(null,p.id) : setRemove(p.id)}>
            {remove === p.id ? t.confirm : t.remove}</button>
        </div>)}
        {!!p.history?.length && <details className="db-plans__history db-analysis-fold">
          <summary>{t.history} · {p.history.length}</summary>
          {[...p.history].reverse().map((h,i) => <p key={i}>{h.date} · {actions[h.action]} · {h.label} · {formatCost(h.cents/100,h.currency)}
            {" · "}{h.annual ? t.annual : t.monthly} · {t.renewal} {h.renewal}</p>)}
        </details>}
      </div>;
    })}
    {edit ? <form onSubmit={e => {
      e.preventDefault();
      if (!busy && cents != null && edit.label.trim()) void save({ ...edit, cents },null);
    }}>
      <p className="db-set-note">{!edit.source ?
        (locale === "zh" ? "关联本机用量来源后才能对照 API 参考价。" : "Link a local source to compare API estimates.") :
        (locale === "zh" ? "对照将汇总此来源下所有本机账号。请核对实付金额、币种、周期和续费日。" : "All local accounts for this source are combined. Check price, currency, cycle and renewal.")}</p>
      <fieldset disabled={busy} className="db-plan-fields">
        <label>{t.label}<input className="db-search" required maxLength={48} value={edit.label}
          onChange={e => setEdit({ ...edit, label: e.target.value })} /></label>
        <label>{t.amount}<input className="db-search" required inputMode="decimal" placeholder="0.00"
          aria-invalid={!!amount && cents == null} value={amount} onChange={e => setAmount(e.target.value)} /></label>
        <div><span>{t.unit}</span>
          <AnalysisSelect name={t.unit} value={edit.currency} disabled={busy}
            options={[{value:"cny", label:"CNY"}, {value:"usd", label:"USD"}]}
            onChange={value => setEdit({ ...edit, currency: value as Currency })} />
        </div>
        <div><span>{t.cycle}</span>
          <AnalysisSelect name={t.cycle} value={edit.annual ? "year" : "month"} disabled={busy}
            options={[{value:"month", label:t.monthly}, {value:"year", label:t.annual}]}
            onChange={value => setEdit({ ...edit, annual: value === "year" })} />
        </div>
        <div><span>{t.source}</span>
          <AnalysisSelect name={t.source} value={edit.source} disabled={busy}
            options={[{value:"", label:t.other}, ...LOG_SOURCES.map(value => ({ value, label:sourceLabel(value) }))]}
            onChange={value => setEdit({ ...edit, source: value as Plan["source"] })} />
        </div>
        <label>{t.renewal}<input className="db-search" type="date" min="2000-01-01" max="2200-12-31"
          required value={edit.renewal} onChange={e => setEdit({ ...edit, renewal: e.target.value })} /></label>
        <div className="db-plan-actions">
          <label><input type="checkbox" checked={edit.remind} onChange={e => setEdit({ ...edit, remind: e.target.checked })} /> {t.reminder}</label>
          <button type="submit" className="db-btn" disabled={cents == null || !edit.label.trim()}>{t.save}</button>
          <button type="button" className="db-linkbtn" onClick={() => setEdit(null)}>{t.cancel}</button>
        </div>
      </fieldset>
    </form> : <button type="button" className="db-btn" disabled={!plans || busy || plans.length >= 128} onClick={() => start()}>{t.add}</button>}
    {!edit && plans && <PlanComparison plans={active} now={now}
      key={new Date(now).getMonth() + ":" + active.map(p => [p.id,p.source,p.currency,p.annual,p.cents].join()).join()} />}
  </details>;
}
