import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { formatCost } from "../../format";
import { useI18n } from "../../i18n";
import type { Currency, RequestLogSource } from "../../types";
import { LOG_SOURCES, sourceLabel } from "../logs/model";
import { PlanComparison } from "./PlanComparison";
import "./subscriptionBook.css";

const labels = {
  zh: { title: "我的订阅", add: "添加订阅", monthly: "月付", annual: "年付", totals: "月均 / 年合计",
    renewal: "下次续费", due: "3 天内续费", overdue: "日期已过，请核对", label: "套餐名称", source: "本机用量来源",
    amount: "每期实付", unit: "币种", cycle: "周期", other: "不关联", edit: "编辑", remove: "删除",
    confirm: "确认删除", cancel: "取消", save: "保存", reminder: "提前 3 天提醒",
    help: "仅存本机，最多 128 项。按当前价格折算，币种分开统计。提醒需保持应用运行，续费后请更新日期或删除记录。",
    error: "订阅读取或保存失败，请核对输入和本地配置。", retry: "重读" },
  en: { title: "My subscriptions", add: "Add plan", monthly: "Monthly", annual: "Yearly", totals: "Monthly average / year",
    renewal: "Next renewal", due: "Due within 3 days", overdue: "Past date · review", label: "Plan name", source: "Local usage source",
    amount: "Paid per cycle", unit: "Currency", cycle: "Cycle", other: "Unlinked", edit: "Edit", remove: "Remove",
    confirm: "Confirm removal", cancel: "Cancel", save: "Save", reminder: "Remind 3 days ahead",
    help: "Up to 128 local plans. Totals assume current prices and separate currencies. Keep AgentHUD running for reminders. Update dates or remove plans after renewal.",
    error: "Could not load or save plans. Check your input and local settings.", retry: "Reload" },
};
export type Plan = {
  id: string; label: string; currency: Currency; annual: boolean; cents: number;
  source: RequestLogSource | ""; renewal: string; remind: boolean;
};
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

export function SubscriptionBook({ now }: { now: number }) {
  const { locale } = useI18n();
  const t = labels[locale];
  const [plans, setPlans] = useState<Plan[]>();
  const [edit, setEdit] = useState<Plan | null>(null);
  const [amount, setAmount] = useState("");
  const [remove, setRemove] = useState("");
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
  const start = (p?: Plan) => {
    setEdit(p ?? { id: "", label: "", currency: locale === "zh" ? "cny" : "usd", annual: false,
      cents: 0, source: "", renewal: "", remind: false });
    setAmount(p ? (p.cents / 100).toFixed(2) : "");
    setRemove("");
  };
  const save = async (plan: Plan | null, remove: string | null) => {
    setBusy(true);
    try {
      const saved = await invoke<Plan[]>("edit_subscription", { plan, remove, english: locale === "en" });
      setPlans(saved); setError(false); setEdit(null); setRemove("");
    } catch { setError(true); }
    finally { setBusy(false); }
  };
  const cents = parseCents(amount);
  const sorted = [...plans ?? []].sort((a, b) => a.renewal.localeCompare(b.renewal));
  const summary = renewalSummary(sorted, now);
  return <details className="db-plans">
    <summary>{t.title} · {sorted.length}
      {summary.overdue > 0 && <strong data-due="past">{locale === "zh" ? "待核对" : "Past due"} · {summary.overdue}</strong>}
      {summary.due > 0 && <strong data-due="soon">{t.due} · {summary.due}</strong>}
    </summary>
    {summary.upcoming.length > 0 && <p className="num">
      {locale === "zh" ? "未来 30 天（含今天，每项仅计下次续费）" : "Next renewal per plan in 30 days including today"}
      {summary.upcoming.map(([currency, cents]) => <b key={currency}> · {formatCost(cents / 100, currency)}</b>)}
    </p>}
    <p className="db-set-note">{t.help}</p>
    {error && <p role="alert">{t.error} {!plans && <button type="button" className="db-btn" onClick={() => setReload(r => r+1)}>{t.retry}</button>}</p>}
    {planTotals(sorted).map(row => <p key={row.currency} className="num">{t.totals} · {formatCost(row.monthly, row.currency)} / {formatCost(row.yearly, row.currency)}</p>)}
    {sorted.map(p => {
      const days = renewalDays(p.renewal, now);
      return <div className="db-plans__row" key={p.id}>
        <b>{p.label}</b>
        {p.source && <span>{sourceLabel(p.source)}</span>}
        <span>{formatCost(p.cents / 100, p.currency)} · {p.annual ? t.annual : t.monthly}</span>
        <span data-due={days < 0 ? "past" : days <= 3 ? "soon" : undefined}>{p.renewal} {days < 0 ? t.overdue :
          days === 0 ? (locale === "zh" ? "今天续费" : "Due today") : days <= 3 ? t.due : ""} {p.remind && " · " + t.reminder}</span>
        {!edit && <div>
          <button type="button" className="db-linkbtn" disabled={busy} onClick={() => remove === p.id ? setRemove("") : start(p)}>
            {remove === p.id ? t.cancel : t.edit}</button>
          <button type="button" className="db-linkbtn" disabled={busy} onClick={() => remove === p.id ? void save(null,p.id) : setRemove(p.id)}>
            {remove === p.id ? t.confirm : t.remove}</button>
        </div>}
      </div>;
    })}
    {edit ? <form onSubmit={e => {
      e.preventDefault();
      if (!busy && cents != null && edit.label.trim()) void save({ ...edit, cents },null);
    }}>
      <fieldset disabled={busy} className="db-ranking__filters">
        <label>{t.label}<input className="db-search" required maxLength={48} value={edit.label}
          onChange={e => setEdit({ ...edit, label: e.target.value })} /></label>
        <label>{t.amount}<input className="db-search" required inputMode="decimal" placeholder="0.00"
          aria-invalid={!!amount && cents == null} value={amount} onChange={e => setAmount(e.target.value)} /></label>
        <label>{t.unit}<select value={edit.currency} onChange={e => setEdit({ ...edit, currency: e.target.value as Currency })}>
          <option value="cny">CNY</option><option value="usd">USD</option></select></label>
        <label>{t.cycle}<select value={edit.annual ? "year" : "month"} onChange={e => setEdit({ ...edit, annual: e.target.value === "year" })}>
          <option value="month">{t.monthly}</option><option value="year">{t.annual}</option></select></label>
        <label>{t.source}<select value={edit.source} onChange={e => setEdit({ ...edit, source: e.target.value as Plan["source"] })}>
          <option value="">{t.other}</option>{LOG_SOURCES.map(s => <option key={s} value={s}>{sourceLabel(s)}</option>)}</select></label>
        <label>{t.renewal}<input className="db-search" type="date" min="2000-01-01" max="2200-12-31"
          required value={edit.renewal} onChange={e => setEdit({ ...edit, renewal: e.target.value })} /></label>
        <label><input type="checkbox" checked={edit.remind} onChange={e => setEdit({ ...edit, remind: e.target.checked })} /> {t.reminder}</label>
        <button type="submit" className="db-btn" disabled={cents == null || !edit.label.trim()}>{t.save}</button>
        <button type="button" className="db-linkbtn" onClick={() => setEdit(null)}>{t.cancel}</button>
      </fieldset>
    </form> : <button type="button" className="db-btn" disabled={!plans || busy || plans.length >= 128} onClick={() => start()}>{t.add}</button>}
    {!edit && plans && <PlanComparison plans={plans} now={now}
      key={new Date(now).getMonth() + ":" + plans.map(p => p.id).join()} />}
  </details>;
}
