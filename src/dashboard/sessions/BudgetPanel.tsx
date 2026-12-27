import { AnalysisSelect } from "../AnalysisSelect";
import { sessionTokens } from "./sessionTokens";
import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import type { Currency, LiveSession } from "../../types";
import { BudgetBacktest } from "./BudgetBacktest";
import { ruleKey, useBudgets, validRule, type Cycle, type Rule } from "./BudgetProvider";
import { formatTaskCost, stamp, targetName, taskCosts } from "./taskTimeline";
import { SessionPager, PICK_SIZE } from "./SessionPager";
import { sourceLabel } from "../logs/model";
import { open } from "@tauri-apps/plugin-dialog";
import { budgetPath } from "./budgetPath";
import { invoke } from "@tauri-apps/api/core";

type Spike = { start: number; at: number; amount: number; average: number; samples: number;
  agent_delta: number; top_models: [string, number][] };
type Spikes = [string, Currency, Spike][];

export function BudgetPanel({ sessions, currency }: { sessions: LiveSession[]; currency: Currency }) {
  const { t, locale } = useI18n();
  const state = useBudgets();
  const [path, setPath] = useState("");
  const [pickerError, setPickerError] = useState(false);
  const [cycle, setCycle] = useState<Cycle>("day");
  const [unit, setUnit] = useState(currency);
  const [value, setValue] = useState("");
  const [warn, setWarn] = useState("80");
  const [background, setBackground] = useState(false);
  const [spike, setSpike] = useState(false);
  const [reports, setReports] = useState<Spikes>([]);
  const hasSpikes = state?.rules.some(r => r.background && r.spike && r.cycle === "day");
  useEffect(() => {
    if (!hasSpikes) { setReports([]); return; }
    let active = true;
    void invoke<Spikes>("get_budget_spikes").then(data => {
      if (active) setReports(data);
    }).catch(() => { if (active) setReports([]); });
    return () => { active = false; };
  }, [hasSpikes, state?.usage]);
  const [remove, setRemove] = useState("");
  const [expanded, setExpanded] = useState(state?.focus ?? "");
  const [page, setPage] = useState(0);
  const panel = useRef<HTMLDetailsElement>(null);
  const paths = useMemo(() => [...new Set(sessions.filter(s =>
    s.source === "claude" || s.source === "codex").map(s => s.project).filter((p): p is string => !!p))].sort(), [sessions]);
  useEffect(() => {
    if (state?.focus && panel.current) {
      panel.current.open = true;
      setPage(0);
      setExpanded(state.focus);
      const index = state.rules.findIndex(rule => ruleKey(rule) === state.focus);
      const row = panel.current.querySelectorAll(".db-budget-row")[index];
      (row ?? panel.current).scrollIntoView({ block: "start" });
    }
  }, [state?.focus]);
  if (!state) return null;
  const { rules, usage, busy, failed, save, reload } = state;
  const draft = { path: path.trim(), cycle, currency: unit, limit: Number(value), warn: Number(warn), background,
    spike: background && cycle === "day" && spike };
  const key = ruleKey(draft);
  // Prefer exact legacy keys so users who saved two spellings can still
  // edit or delete either one without silently overwriting the other.
  const existing = rules.find(r => ruleKey(r) === key) ??
    rules.find(r => r.cycle === cycle && budgetPath(r.path) === budgetPath(draft.path));
  const edit = (r: Rule) => {
    setPath(r.path); setCycle(r.cycle); setUnit(r.currency); setValue(String(r.limit));
    setWarn(String(r.warn ?? 80)); setBackground(!!r.background);
    setSpike(!!r.spike);
    panel.current?.querySelector("input")?.focus();
  };
  return <details className="db-project-cost db-budgets db-analysis-fold" ref={panel}>
    <summary>{t("dashboard.sessions.budget.title")} · {rules.length}</summary>
    <p>{t("dashboard.sessions.budget.scope")}</p>
    <form className="db-ranking__filters" onSubmit={event => {
      event.preventDefault();
      if (!validRule(draft)) return;
      const preserve = existing?.limit === draft.limit && existing.currency === unit && (existing.warn ?? 80) === draft.warn;
      const rule = { ...draft, path: existing?.path ?? draft.path, acknowledged: preserve ? existing.acknowledged : undefined };
      if (save(existing ? rules.map(r => r === existing ? rule : r) : [...rules, rule])) {
        setPage(0); setExpanded(ruleKey(rule)); setPath(""); setValue(""); setRemove("");
        setWarn("80"); setBackground(false); setSpike(false);
      }
    }}>
      <input list="budget-paths" value={path} required onChange={e => setPath(e.target.value)}
        aria-label={t("dashboard.sessions.project.name")} placeholder={t("dashboard.sessions.budget.path")} />
      <datalist id="budget-paths">{paths.map(p => <option key={p} value={p} />)}</datalist>
      <button type="button" className="db-linkbtn" onClick={async () => {
        setPickerError(false);
        try {
          const picked = await open({ directory: true, multiple: false });
          if (picked) setPath(picked);
        } catch { setPickerError(true); }
      }}>{t("dashboard.agentAssets.select.chooseDir")}</button>
      {pickerError && <span role="alert">{t("dashboard.agentAssets.select.chooseDirFailed")}</span>}
      <AnalysisSelect name={t("dashboard.sessions.budget.cycle")} value={cycle} onChange={v => setCycle(v as Cycle)}
        options={[{value:"day", label:t("dashboard.sessions.budget.day")}, {value:"month", label:t("dashboard.sessions.budget.month")}]} />
      <input type="number" min="0.01" max="1000000000000" step="0.01" required value={value}
        aria-label={t("dashboard.sessions.budget.limit")} placeholder={t("dashboard.sessions.budget.limit")}
        onChange={e => setValue(e.target.value)} />
      <AnalysisSelect name={t("dashboard.sessions.budget.unit")} value={unit} onChange={v => setUnit(v as Currency)}
        options={[{value:"usd",label:"USD"},{value:"cny",label:"CNY"}]} />
      <label>{t("dashboard.sessions.budget.warn")} <input type="number" min="1" max="99" step="1" required
        value={warn} onChange={e => setWarn(e.target.value)} /> %</label>
      <label><input type="checkbox" checked={background} onChange={e => setBackground(e.target.checked)} />
        {t("dashboard.sessions.budget.background")}</label>
      {background && cycle === "day" && <label><input type="checkbox" checked={spike}
        onChange={e => setSpike(e.target.checked)} />{t("dashboard.sessions.budget.spike")}</label>}
      <button type="submit" disabled={!validRule(draft)} className="db-btn db-btn--sm">
        {t(existing ? "dashboard.sessions.budget.update" : "common.save")}
      </button>
      {!!rules.length && <button type="button" className="db-linkbtn" disabled={busy} onClick={reload}>
        {t("dashboard.sessions.budget.refresh")}
      </button>}
    </form>
    {(background || rules.some(r => r.background)) && <p>{t("dashboard.sessions.budget.island")}</p>}
    {((background && cycle === "day") || hasSpikes) && <p>{t("dashboard.sessions.budget.spikeHint")}</p>}
    {failed && <p role="alert">{t("dashboard.sessions.trend.error")}</p>}
    {busy && <p role="status">{t("common.loading")}</p>}
    {rules.map(rule => {
      const id = ruleKey(rule);
      const row = usage.find(item => item.rule === rule);
      const forecast = row?.forecast;
      const report = rule.spike && rule.background && rule.cycle === "day" && reports.find(([p, c, s]) =>
        p === budgetPath(rule.path) && c === rule.currency && s.start === row?.from)?.[2];
      const estimate = forecast?.estimate;
      const pages = Math.ceil((row?.tasks.length ?? 0) / PICK_SIZE);
      const current = Math.max(0, Math.min(page, pages - 1));
      const money = (amount: number) => formatTaskCost(amount, rule.currency);
      return <section key={id} className="db-budget-row" data-level={row?.level}>
        <div className="db-compare__links">
          <strong>{rule.path} · {t(rule.cycle === "day" ? "dashboard.sessions.budget.day" : "dashboard.sessions.budget.month")}</strong>
          <span>{row ? money(row.amount) + (row.missing ? "*" : "") : "—"} / {money(rule.limit)}</span>
          <span>{t("dashboard.sessions.budget.warn")} {rule.warn ?? 80}%{rule.background && " · " + t("dashboard.sessions.budget.background")}</span>
          <button type="button" className="db-linkbtn" onClick={() => edit(rule)}>{t("dashboard.sessions.budget.edit")}</button>
          {remove !== id ? <button type="button" className="db-linkbtn" onClick={() => setRemove(id)}>{t("common.delete")}</button>
            : <>
              <button type="button" className="db-linkbtn" onClick={() => {
                if (save(rules.filter(r => r !== rule))) { setRemove(""); if (existing === rule) { setPath(""); setValue(""); setBackground(false); setWarn("80"); setSpike(false); } }
              }}>{t("dashboard.sessions.budget.confirm")}</button>
              <button type="button" className="db-linkbtn" onClick={() => setRemove("")}>{t("common.cancel")}</button>
            </>}
        </div>
        {rule.cycle === "month" && <BudgetBacktest rule={rule} />}
        {rule.spike && rule.background && <strong>{t("dashboard.sessions.budget.spike")}</strong>}
        {report && <div className="db-budget-forecast">
          <strong>{t("dashboard.sessions.budget.spikeSummary", {
            time: stamp(report.at), amount: money(report.amount), avg: money(report.average),
            days: report.samples, ratio: (report.amount / report.average).toFixed(1),
          })}</strong>
          {report.top_models.map(([model, delta]) => <p key={model}>{model} · +{money(delta)}</p>)}
          <p>{t("dashboard.sessions.budget.spikeAgents")} {report.agent_delta > 0 ? "+" : ""}{money(report.agent_delta)}</p>
          <button type="button" className="db-linkbtn" onClick={() => { setExpanded(id); setPage(0); }}>
            {t("dashboard.sessions.budget.todayTasks")}</button>
        </div>}
        {row && <>
          <div className="db-compare__links">
            <progress max={1} value={Math.min(row.ratio, 1)} aria-label={rule.path} />
            <span>{Math.floor(row.ratio * 1000 + 1e-9) / 10}%</span>
            {row.level > 0 && <strong>{t(row.level === 2 ? "dashboard.sessions.budget.over" : "dashboard.sessions.budget.near", { n: rule.warn ?? 80 })}</strong>}
            {row.missing > 0 && <span>{t("dashboard.sessions.cost.partial", { n: row.missing })}</span>}
            <span>{stamp(row.from)} – {stamp(row.to)}</span>
            <button type="button" className="db-linkbtn" aria-expanded={expanded === id}
              onClick={() => { setPage(0); setExpanded(expanded === id ? "" : id); }}>{t("dashboard.sessions.project.tasks")} · {row.tasks.length}</button>
          </div>
          {!!row.models.length && <div className="db-compare__links">
            <span>{t("dashboard.sessions.budget.fixPrices")}</span>
            {row.models.map(model => <button type="button" className="db-linkbtn" key={model}
              onClick={() => state.price(rule, model)}>{model}</button>)}
          </div>}
          {forecast && <div className="db-budget-forecast">
            {forecast.allowance != null && <p>{t("dashboard.sessions.forecast.allowance", {
              left: money(forecast.remaining), days: forecast.dates, amount: money(forecast.allowance),
            })}</p>}
            {estimate ? <>
              <div className="db-compare__links">
                <strong>{t("dashboard.sessions.forecast.total", { amount: money(estimate.total) })}</strong>
                {estimate.exceeds && <strong className="db-budget-excess">{t("dashboard.sessions.forecast.excess", {
                  amount: money(estimate.total - rule.limit),
                })}</strong>}
                {row.level < 2 && (estimate.hit != null ? t("dashboard.sessions.forecast.hit", {
                  date: new Date(estimate.hit).toLocaleDateString(locale, { month: "short", day: "numeric" }),
                }) : t("dashboard.sessions.forecast.safe"))}
              </div>
              <p>{t("dashboard.sessions.forecast.basis", {
                days: estimate.days, active: estimate.active, amount: money(estimate.pace),
              })}</p>
            </> : <p>{t(row.missing ? "dashboard.sessions.forecast.missing" : "dashboard.sessions.forecast.short")}</p>}
          </div>}
          {expanded === id && <div className="db-budget-tasks">
            {!row.tasks.length && <p>{t("dashboard.sessions.tasks.empty")}</p>}
            <SessionPager page={current} pages={pages} onChange={setPage} />
            {row.tasks.slice(current * PICK_SIZE, (current + 1) * PICK_SIZE).map(({ group, amount, missing }) => <details key={group.key}>
              <summary>{targetName(group.root)} · {sourceLabel(group.root.source)} · {stamp(group.end)} · {missing && missing >= group.requests ? "—" : money(amount) + (missing ? "*" : "")}</summary>
              <p>{group.requests} {t("dashboard.sessions.colRequests")} · <span title={group.tokens.toLocaleString()}>{sessionTokens(group.tokens)} tokens</span> · {t("dashboard.sessions.cost.agents")} {money(group.members.reduce((sum, m) =>
                sum + (m.depth ? (rule.currency === "usd" ? m.session.cost_usd : m.session.cost_cny) : 0), 0))}</p>
              {taskCosts(group)?.models.map(m => <p key={m.model_id}>{m.model_id || t("dashboard.sessions.cost.unknown")} · {m.unpriced_requests && m.unpriced_requests >= m.requests ? "—" : money(rule.currency === "usd" ? m.cost_usd : m.cost_cny) + (m.unpriced_requests ? "*" : "")}</p>)}
            </details>)}
          </div>}
        </>}
      </section>;
    })}
  </details>;
}
