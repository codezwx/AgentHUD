import { useEffect, useRef, useState } from "react";
import { AnalysisSelect } from "../AnalysisSelect";
import { invoke } from "@tauri-apps/api/core";
import { formatCost } from "../../format";
import { useI18n } from "../../i18n";
import type { Currency, RequestLogSource } from "../../types";
import { LOG_SOURCES, sourceLabel } from "../logs/model";
import { PlanComparison } from "./PlanComparison";
import { CodexExpiry } from "./CodexExpiry";
import { SubscriptionDiagnostics } from "./SubscriptionDiagnostics";
import { DetectedPlans } from "./DetectedPlans";
import { SubscriptionChanges } from "./SubscriptionChanges";
import { RenewalCalendar } from "./RenewalCalendar";
import { draftsReady } from "./subscriptionDrafts";
import { sourceLabelOf } from "./model";
import { detectPlans, freeCursor, goAccounts, listPrice, localDate, suggestedLinks, matchesSource, trackingOf, parseCents, type LocalHint, type Reading } from "./planDetection";
export { parseCents } from "./planDetection";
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
type Change = Pick<Plan,"renewal" | "label" | "currency" | "cents" | "annual" | "review_price" | "review_date"> & { action: Action | "edit" | "sync"; date: string };
export type Plan = {
  remind_days?:1|3|7; expiry_only?:boolean;
  tracking?: {provider:Reading["source"]; marker:string; tier:string}; revision?:number; review_price?:boolean; review_date?:boolean;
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
    if (p.review_date) continue;
    const days = renewalDays(p.renewal, now);
    if (days < 0) { overdue++; continue; }
    if (p.expiry_only) continue;
    if (days <= 3) due++;
    if (!p.review_price && days < 30) upcoming.set(p.currency, (upcoming.get(p.currency) ?? 0) + p.cents);
  }
  return { overdue, due, upcoming: [...upcoming] };
}

export function planTotals(plans: Plan[]) {
  const totals = new Map<Currency, number>();
  for (const plan of plans) if (!plan.review_price && !plan.expiry_only) totals.set(plan.currency,
    (totals.get(plan.currency) ?? 0) + plan.cents * (plan.annual ? 1 : 12));
  return [...totals].map(([currency, cents]) => ({
    currency, monthly: cents / 1200, yearly: cents / 100,
  }));
}

const EMPTY_SERIES: Reading[] = [];
export function SubscriptionBook({ now, series = EMPTY_SERIES, sources, failures, refreshing, refreshLive, standalone, onManage }: {
  standalone?:boolean; onManage?:()=>void;
  now:number; series?:Reading[]; sources:Reading["source"][]; failures?:string[] | null; refreshing?:boolean; refreshLive?:()=>void;
}) {
  const { locale } = useI18n();
  const t = labels[locale];
  const zh = locale === "zh";
  const writes = useRef(0);
  const [checked, setChecked] = useState("");
  const [conflict,setConflict] = useState(false);
  const [plans, setPlans] = useState<Plan[]>();
  const [edit, setEdit] = useState<Plan | null>(null);
  const [amount, setAmount] = useState("");
  const [remove, setRemove] = useState("");
  const [pending, setPending] = useState<{id:string; action:Action}>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);
  const [expanded,setExpanded] = useState(!!standalone);
  const [hintFailed,setHintFailed] = useState(false);
  const [hints,setHints] = useState<LocalHint[]>([]);
  useEffect(() => {
    if (!expanded) return;
    const check = () => { if (!document.hidden) setReload(n=>n+1); };
    const timer = window.setInterval(check,30_000);
    document.addEventListener("visibilitychange",check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange",check);
    };
  }, [expanded]);
  useEffect(() => {
    let live = true;
    if (!expanded || !sources.length) { setHints([]); return; }
    if (refreshing) return;
    draftsReady().then(()=>invoke<LocalHint[]>("subscription_hints",{
      codex:sources.includes("codex"), claude:sources.includes("claude"), sources, seriesIds:series.map(r=>r.id ?? ""),
    })).then(rows=>{
      if (!live) return;
      if (!Array.isArray(rows)) throw Error("Invalid subscription hints");
      setHintFailed(false);
      setHints(rows.flatMap(h=>{
        if (!sources.includes(h.source)) return [];
        if (h.row==null) return [h];
        const r=series[h.row];
        return r?.id && r.source===h.source ? [{...h,id:r.id}] : [];
      }));
    }).catch(()=>{ if (live) { setHints([]); setHintFailed(true); } }); // Keep the scoped quota history available offline.
    return () => { live = false; };
  },[expanded,sources,reload,series,refreshing]);
  useEffect(() => {
    let live = true;
    if (busy) return;
    const version = writes.current;
    invoke<Plan[]>("local_subscriptions").then(p => {
      if (!live || version !== writes.current) return;
      setPlans(p);
      if (expanded) setChecked(new Date().toLocaleTimeString(zh ? "zh-CN" : "en-US",{hour12:false}));
    }, () => { if (live && version === writes.current) setError(true); });
    return () => { live = false; };
  }, [reload,expanded,busy,zh,refreshing]);
  const start = (p?: Plan) => {
    setEdit(p ?? { id: "", label: "", currency: locale === "zh" ? "cny" : "usd", annual: false,
      cents: 0, source: "", renewal: "", remind: false });
    setPending(undefined);
    setConflict(false);
    setAmount(p && !p.review_price ? (p.cents / 100).toFixed(2) : "");
    setRemove("");
  };
  const save = async (plan: Plan | null, remove: string | null, action?: Action) => {
    writes.current++;
    setBusy(true);
    try {
      const saved = action && plan
        ? await invoke<Plan[]>("subscription_action", { id:plan.id, expected:plan.renewal, action, english:locale === "en" })
        : await invoke<Plan[]>("edit_subscription", { plan, remove, english: locale === "en" });
      if (!Array.isArray(saved)) throw new Error("Invalid subscription update");
      setPending(undefined);
      setPlans(saved); setError(false); setEdit(null); setRemove("");
    } catch (e) {
      if (String(e).includes("stale plan")) setConflict(true);
      else setError(true);
    }
    finally { setBusy(false); }
  };
  const importPlans = async (batch:Plan[]) => {
    if (busy) return false;
    writes.current++;
    setBusy(true);
    try {
      await draftsReady();
      const saved = await invoke<Plan[]>("import_subscriptions",{plans:batch,english:locale === "en"});
      if (!Array.isArray(saved)) throw Error("Invalid response");
      setPlans(saved); setError(false); setPending(undefined); setRemove("");
      return true;
    } catch { setError(true); return false; }
    finally { setBusy(false); }
  };
  const liveHints = hints.filter(h=>sources.includes(h.source) && (!h.id || series.some(r=>r.id===h.id)));
  const goRefs = goAccounts(series);
  const goNumber = (h?:LocalHint) => h?.source==="opencodego" && h.id ? goRefs.get(h.id)?.number : undefined;
  const codex = liveHints.find(h=>h.source==="codex" && h.marker);
  const available = liveHints.filter(h=>trackingOf(h) && !plans?.some(p=>p.tracking?.marker===h.marker));
  const toggleSync = async (p:Plan, chosen?:LocalHint) => {
    const tracking = p.tracking ? null : trackingOf(chosen);
    if (busy || refreshing || (!p.tracking && !tracking)) return;
    writes.current++;
    setBusy(true);
    try {
      const saved = await invoke<Plan[]>("set_subscription_sync", {
        id:p.id, revision:p.revision ?? 0,
        tracking,
      });
      if (!Array.isArray(saved)) throw Error("Invalid response");
      setPlans(saved); setError(false);
    } catch { setError(true); }
    finally { setBusy(false); }
  };
  const original = plans?.find(p=>p.id===edit?.id);
  const cents = parseCents(amount);
  const sorted = [...plans ?? []].sort((a, b) => Number(activePlan(b))-Number(activePlan(a)) || a.renewal.localeCompare(b.renewal));
  const active = sorted.filter(activePlan);
  const links = suggestedLinks(sorted,liveHints);
  const priced = active.filter(p=>!p.review_price);
  const summary = renewalSummary(active, now);
  const suggestions = plans && plans.length < 128 ? detectPlans(series, plans,
    liveHints, now) : [];
  const actions = { renew:t.renew, cancel:t.stop, pause:t.pause, resume:t.resume, edit:t.before, sync:zh ? "自动同步前" : "Before sync" };
  const totals=planTotals(active);
  const cost=(period:"monthly"|"yearly")=>totals.map(row=>formatCost(row[period],row.currency)).join(" + ") || "—";
  const retrySync=()=>{setError(false);setChecked("");refreshLive?.();setReload(n=>n+1);};
  if (onManage) return <section className="db-plans__sync">
    <span>{t.title} · {active.length}<small>{zh?"月均":"Monthly average"} {cost("monthly")} · {t.due} {summary.due}</small></span>
    <button type="button" className="db-btn" onClick={onManage}>{zh?"订阅管理":"Manage subscriptions"} →</button>
  </section>;
  return <>
  {standalone && <section className="db-subscription-stats">
    {[[zh?"月均订阅费":"Monthly average",cost("monthly")],[zh?"预计全年费用":"Annual estimate",cost("yearly")],
      [t.due,summary.due],[t.active,active.length]].map(([label,value])=><div key={label}>
        <span>{label}</span><strong className="num">{plans ? value : "—"}</strong>
      </div>)}
  </section>}
  {standalone && <RenewalCalendar plans={sorted} now={now}/>}
  <details className="db-plans db-analysis-fold" open={expanded} onToggle={e=>{ if (e.target===e.currentTarget) setExpanded(e.currentTarget.open); }}>
    <summary>{t.title} · {sorted.length}
      {active.length < sorted.length && <span> · {t.active} {active.length}</span>}
      {links.length>0 && <span> · {zh ? "可关联" : "Ready to link"} {links.length}</span>}
      {suggestions.length > 0 && <span> · {locale === "zh" ? "可添加套餐" : "Detected plans"} {suggestions.length}</span>}
      {summary.overdue > 0 && <strong data-due="past">{locale === "zh" ? "待核对" : "Past due"} · {summary.overdue}</strong>}
      {summary.due > 0 && <strong data-due="soon">{t.due} · {summary.due}</strong>}
    </summary>
    {summary.upcoming.length > 0 && <p className="num">
      {locale === "zh" ? "未来 30 天（含今天，每项仅计下次续费）" : "Next renewal per plan in 30 days including today"}
      {summary.upcoming.map(([currency, cents]) => <b key={currency}> · {formatCost(cents / 100, currency)}</b>)}
    </p>}
    <p className="db-set-note">{t.help}</p>
    {(sources.length>0 || sorted.some(p=>p.tracking)) && <div className="db-plans__sync">
      <span>{zh ? "订阅自动同步" : "Automatic plan updates"}
        <small>{zh ? "每 30 秒检查本机登录和额度记录。仅同步平台提供的套餐和账期，实付金额需核对。" : "Checks local data every 30s for available tiers and billing dates. Verify actual payments."}</small>
      </span>
      {checked && <small>{zh ? "上次检查 " : "Checked "}{checked}</small>}
      <button type="button" className="db-linkbtn" disabled={busy || refreshing}
        onClick={retrySync}>
        {refreshing ? (zh ? "同步中…" : "Syncing…") : (zh ? "立即同步" : "Sync now")}</button>
    </div>}
    {expanded && <SubscriptionChanges plans={sorted} busy={busy || !!refreshing} retry={retrySync}
      failed={[...new Set([...(failures??[]),...(hintFailed?[zh?"本机订阅读取":"Local plan lookup"]:[])])]} />}
    {expanded && codex && !edit && <CodexExpiry key={codex.marker}
      hint={active.some(p=>p.review_date && p.tracking?.marker===codex.marker) ? {...codex,until:null} : codex}
      disabled={busy || !!refreshing}
      onChecked={()=>setReload(n=>n+1)} />}
    {sources.length>0 && expanded && <SubscriptionDiagnostics sources={sources} series={series} hints={liveHints}
      plans={sorted} now={now} failures={failures} failed={hintFailed} refreshing={refreshing} reload={reload} />}
    {!edit && links.map(({plan:p,hint:h})=><div key={p.id} className="db-plans__sync db-plans__link">
      <span>{zh ? "已有订阅可关联" : "Link an existing plan"} · {p.label}
        <small>{zh ? "保留实付金额" : "Keep paid amount"} · {h.until && h.until>now
          ? (zh ? "同步套餐和到期日 " : "Sync tier and expiry ")+localDate(h.until)
          : (zh ? "仅同步套餐，保留续费日 " : "Tier only. Keep renewal ")+p.renewal}</small>
        {h.source==="codex" && h.until && localDate(h.until)<p.renewal && <small>
          {zh ? "早于已填续费日，关联后保留 " : "Earlier expiry. Linking keeps "}{p.renewal}
        </small>}
        {h.previous_until && h.previous_until>now && !h.until && <small>
          {zh ? "上次识别到期日 " : "Last known expiry "}{localDate(h.previous_until)}
          {zh ? "，仅供核对" : " · verify"}
        </small>}
      </span>
      <button type="button" className="db-btn" disabled={busy || refreshing}
        onClick={()=>void toggleSync(p,h)}>{(zh ? "关联当前 " : "Link current ")+sourceLabelOf(h.source)+" · "+h.plan}</button>
    </div>)}
    {liveHints.filter(h=>h.cached_status).map(h=>h.marker ?
      <div className="db-plans__sync" key={h.source}>
        <span>Cursor · {h.plan}
          <small>{freeCursor(h)
            ? (zh ? "免费套餐，无需续费。升级后会自动识别新套餐。" : "Free plan. No renewal. Upgrades are detected automatically.")
            : (zh ? "仅跟随客户端套餐，实付金额和续费日需核对。" : "Follows the desktop tier. Confirm the paid amount and renewal date.")}</small>
        </span>
        <strong className="db-plans__state" data-live="true">{zh ? "跟随客户端" : "Following desktop"}</strong>
      </div> :
      <p className="db-set-note" key={h.source}>
        Cursor · {h.plan} · {h.cached_status} · {zh ? "客户端账号或套餐状态未确认，仅供参考" : "Unconfirmed desktop account or status. Preview only."}
      </p>
    )}
    {plans && <div hidden={!!edit}>
      <DetectedPlans rows={suggestions} busy={busy || !!refreshing} limit={128-plans.length} onSave={importPlans} plans={sorted}
        onBill={(p,bill)=>{
          const {fields,provider,tier}=bill;
          const name=provider ? [sourceLabelOf(provider),tier].filter(Boolean).join(" ") : "";
          const label=p && bill.goTier && /^OpenCode Go(?: Plus| Teams)?(?: · |$)/.test(p.label)
            ? p.label.replace(/^OpenCode Go(?: Plus| Teams)?/,name) : p?.label??name;
          start(p);
          setEdit(prev=>prev && {...prev,label,
            currency:fields.currency??prev.currency,annual:fields.annual??prev.annual,renewal:fields.renewal??prev.renewal});
          if(fields.amount) setAmount(fields.amount);
          requestAnimationFrame(()=>document.querySelector(".db-plan-fields")?.scrollIntoView({block:"nearest"}));
        }} />
    </div>}
    {error && <p role="alert">{t.error} <button type="button" className="db-btn" onClick={() => {setError(false);setReload(r => r+1);}}>{t.retry}</button></p>}
    {conflict && <p role="alert">{zh ? "记录已更新，请重新打开编辑后保存。" : "This plan changed. Reopen the editor before saving."}</p>}
    {priced.length !== active.length && <p className="db-set-note">{zh ? "套餐已变更，待核对的价格暂不计入费用和 API 对照。" : "Plans awaiting a price check are excluded from costs and API comparisons."}</p>}
    {!standalone && totals.map(row => <p key={row.currency} className="num">{t.totals} · {formatCost(row.monthly, row.currency)} / {formatCost(row.yearly, row.currency)}</p>)}
    {sorted.map(p => {
      const days = renewalDays(p.renewal, now);
      const current = p.tracking && liveHints.find(h=>h.marker===p.tracking?.marker && p.tracking?.provider===h.source);
      const number = goNumber(current);
      const failed=p.tracking && (hintFailed || failures?.includes(sourceLabelOf(p.tracking.provider)));
      const needsReview=p.review_date || p.review_price;
      const title = p.tracking && sourceLabelOf(p.tracking.provider)+" "+p.tracking.tier;
      const matches = available.filter(h=>matchesSource(p,h.source));
      const choices = matches.length || p.source ? matches : available;
      const linkLabel = (h:LocalHint) => {
        const account=series.find(r=>h.id && r.id===h.id)?.displayName;
        const n=goNumber(h);
        return (n ? "#"+n+" · " : "")+(account || sourceLabelOf(h.source))+" · "+h.plan;
      };
      const options: Action[] = activePlan(p) ? (p.review_date ? ["pause","cancel"] : ["renew","pause","cancel"]) : p.status === "paused" ? ["resume","cancel"] : ["resume"];
      const action = pending?.id === p.id ? pending.action : undefined;
      return <div className="db-plans__row" key={p.id}>
        <b>{number && <span className="db-go-account">#{number}</span>}{p.label}</b>
        {p.tracking ? <span className="db-plans__state" data-live={activePlan(p) && !failed && !needsReview && p.tracking.marker===current?.marker}>
          {title && !p.label.toLowerCase().startsWith(title.toLowerCase()) && title+" · "}
          {!activePlan(p) ? (zh ? "同步暂停" : "Sync paused")
            : failed ? (zh?"同步失败":"Sync failed")
            : needsReview ? (zh?"变更待确认":"Review changes")
            : current ? (current.until && current.until>now ? (zh ? "自动同步" : "Auto-sync") : (zh ? "仅同步套餐" : "Tier only"))
            : (zh ? "等待原账号或新数据" : "Waiting for linked account")}
        </span> : <span className="db-plans__state">{p.source && sourceLabel(p.source)+" · "}{zh?"手动维护":"Manual"}</span>}
        {current?.previous_until && current.previous_until>now && !current.until &&
          <span className="db-plans__state">{zh ? "上次识别到期日 · 待核对 " : "Last known expiry · verify "}{localDate(current.previous_until)}</span>}
        {p.review_price ? <button type="button" className="db-linkbtn" data-due="soon"
          disabled={busy || !!edit} onClick={()=>start(p)}>{zh ? "价格待核对" : "Review price"}</button> :
          <span>{formatCost(p.cents / 100, p.currency)} · {p.annual ? t.annual : t.monthly}</span>}
        {!activePlan(p) ? <span>{p.status === "paused" ? t.paused : t.cancelled}</span> :
          p.review_date ? <span data-due="soon">{zh ? "新到期日待确认" : "Awaiting new expiry"}</span> :
          <span data-due={days < 0 ? "past" : days <= 3 ? "soon" : undefined}>{p.renewal} {days < 0 ? t.overdue :
            p.expiry_only ? (zh?"到期不续":"Expires") :
            days === 0 ? (locale === "zh" ? "今天续费" : "Due today") : days <= 3 ? t.due : ""} {p.remind && (zh?" · 提前 "+(p.remind_days??3)+" 天提醒":" · Alert "+(p.remind_days??3)+" days ahead")}</span>}
        {!edit && (action ? <div>
          <span>{actions[action]} · {p.renewal}{action === "renew" && " → " + nextDate(p)}</span>
          <button type="button" className="db-btn" disabled={busy} onClick={() => void save(p,null,action)}>{t.yes}</button>
          <button type="button" className="db-linkbtn" disabled={busy} onClick={() => setPending(undefined)}>{t.cancel}</button>
        </div> : <div>
          {remove !== p.id && (p.tracking ?
            <button type="button" className="db-linkbtn" disabled={busy || refreshing}
              onClick={()=>void toggleSync(p)}>{zh ? "停止同步" : "Stop sync"}</button>
            : activePlan(p) && !links.some(l=>l.plan.id===p.id) && choices.length>0 && (matches.length===1 ?
              <button type="button" className="db-linkbtn" disabled={busy || refreshing}
                onClick={()=>void toggleSync(p,matches[0])}>{(zh ? "关联当前 " : "Link current ")+linkLabel(matches[0])}</button>
              : <AnalysisSelect name={p.label+(zh ? " 关联账号" : " Link account")} value="" disabled={busy || refreshing}
                options={[{value:"",label:zh ? "关联账号" : "Link account"},...choices.map(h=>({
                  value:h.marker!,label:linkLabel(h)}))]}
                onChange={v=>{
                  const selected=choices.find(h=>h.marker===v);
                  if (selected) void toggleSync(p,selected);
                }} />))}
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
          {[...p.history].reverse().map((h,i) => <p key={i}>{h.date} · {actions[h.action]} · {h.label} · {h.review_price ? (zh ? "价格待核对" : "Price unverified") : formatCost(h.cents/100,h.currency)}
            {" · "}{h.annual ? t.annual : t.monthly} · {h.review_date ? (zh ? "到期日待确认" : "Expiry unverified") : t.renewal + " " + h.renewal}</p>)}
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
      {!edit.review_date && codex?.until && codex.marker===edit.tracking?.marker && localDate(codex.until)!==edit.renewal &&
        <button type="button" className="db-linkbtn" disabled={busy} onClick={()=>{
          if (codex.until) setEdit({...edit,renewal:localDate(codex.until),anchor:null});
        }}>{zh ? "采用 Codex 套餐到期日 " : "Use Codex expiry "}{localDate(codex.until)}</button>}
      {edit.review_date && <p className="db-set-note">{zh ? "暂未读到新套餐的到期日，旧日期已暂停提醒。可等待同步或修改续费日。" : "New expiry unavailable. Reminders are on hold. Wait for sync or change the renewal date."}</p>}
      {edit.review_price && <div className="db-plans__sync">
        <span>{zh ? "核对每期实付" : "Verify payment"} · {edit.tracking?.tier}</span>
        <button className="db-linkbtn" type="button" disabled={busy}
          onClick={()=>{
            if (original) { setEdit({...edit,currency:original.currency}); setAmount((original.cents/100).toFixed(2)); }
          }}>{zh ? "沿用原金额" : "Previous amount"} {formatCost(edit.cents/100,original?.currency ?? edit.currency)}</button>
        {edit.tracking && !edit.annual && listPrice(edit.tracking.provider,liveHints.find(h=>h.marker===edit.tracking?.marker)?.plan ?? edit.tracking.tier).monthly.map(n=>
          <button key={n} type="button" disabled={busy} className="db-linkbtn"
            onClick={()=>{setEdit({...edit,currency:"usd"});setAmount(n.toFixed(2));}}>{zh ? "参考价" : "List price"} ${n}</button>)}
      </div>}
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
          <label><input type="checkbox" checked={edit.remind} onChange={e => setEdit({ ...edit, remind: e.target.checked })} /> {zh?"桌面提醒":"Reminder"}</label>
          {edit.remind && <AnalysisSelect name={zh?"提前提醒":"Notify before"} value={String(edit.remind_days??3)}
            options={[1,3,7].map(n=>({value:String(n),label:zh?"提前 "+n+" 天":n+" days before"}))}
            onChange={v=>setEdit({...edit,remind_days:Number(v) as 1|3|7})}/>}
          <label><input type="checkbox" checked={!!edit.expiry_only} onChange={e=>setEdit({...edit,expiry_only:e.target.checked})}/>
            {zh?"到期不续（仅本机记录）":"Expires without renewal (local only)"}</label>
          <button type="submit" className="db-btn" disabled={cents == null || !edit.label.trim()}>{t.save}</button>
          <button type="button" className="db-linkbtn" onClick={() => {setEdit(null); setConflict(false);}}>{t.cancel}</button>
        </div>
      </fieldset>
    </form> : <button type="button" className="db-btn" disabled={!plans || busy || plans.length >= 128} onClick={() => start()}>{t.add}</button>}
    {!edit && plans && <PlanComparison plans={priced} now={now}
      key={new Date(now).getMonth() + ":" + priced.map(p => [p.id,p.source,p.currency,p.annual,p.cents].join()).join()} />}
  </details></>;
}
