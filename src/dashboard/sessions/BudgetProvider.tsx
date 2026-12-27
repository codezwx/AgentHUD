import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { canonicalModelId } from "../../modelName";
import { useI18n } from "../../i18n";
import type { Currency, LiveSession } from "../../types";
import { monthlyForecast, type BudgetHistory } from "./budgetForecast";
import { budgetPath } from "./budgetPath";
import { formatTaskCost, groupTasks, type TaskGroup } from "./taskTimeline";

const STORAGE = "agenthud.project-budgets.v1";
export type Cycle = "day" | "month";
export type Rule = {
  path: string; cycle: Cycle; currency: Currency; limit: number;
  warn?: number; background?: boolean; spike?: boolean;
  acknowledged?: { from: number; level: number };
};
type Period = BudgetHistory & { sessions: LiveSession[] };
type Ledger = [Period | null, Period | null];
export const ruleKey = (r: Pick<Rule, "path" | "cycle">) => JSON.stringify([r.path, r.cycle]);

export function validRule(r: Rule) {
  return !!r && typeof r.path === "string" && r.path.trim().length > 0 &&
    (r.cycle === "day" || r.cycle === "month") && (r.currency === "usd" || r.currency === "cny") &&
    Number.isFinite(r.limit) && r.limit >= 0.01 && r.limit <= 1e12 &&
    (r.warn === undefined || (Number.isInteger(r.warn) && r.warn >= 1 && r.warn <= 99)) &&
    (r.background === undefined || typeof r.background === "boolean") &&
    (r.spike === undefined || typeof r.spike === "boolean");
}

export function backgroundRules(rules: Rule[]) {
  return rules.filter(r => validRule(r) && r.background).map(r => ({
    path: budgetPath(r.path), cycle: r.cycle, currency: r.currency, limit: r.limit, warn: r.warn ?? 80,
    spike: r.cycle === "day" && !!r.spike,
  }));
}

// Serialize writes so a rapid edit followed by disabling cannot land out of order.
let pendingSync = Promise.resolve();

function readRules(): Rule[] {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE) ?? "[]");
    return Array.isArray(saved) ? saved.filter(validRule) : [];
  } catch { return []; }
}

export function budgetUsage(rules: Rule[], ledger: Ledger) {
  const indexes = ledger.map(period => {
    const byPath = new Map<string, TaskGroup[]>();
    if (period) for (const group of groupTasks(period.sessions)) {
      const path = budgetPath(group.root.project ?? "");
      if (!path) continue;
      const tasks = byPath.get(path) ?? [];
      tasks.push(group);
      byPath.set(path, tasks);
    }
    return byPath;
  });
  const sessionIndex = new Map(ledger[1]?.sessions.map((session, i) => [session, i]));
  return rules.flatMap(rule => {
    const index = rule.cycle === "day" ? 0 : 1;
    const period = ledger[index];
    if (!period) return [];
    const tasks = (indexes[index].get(budgetPath(rule.path)) ?? []).map(group => ({
      group, amount: group[rule.currency],
      missing: group.members.reduce((n, { session }) => n + session.unpriced_requests, 0),
    })).sort((a, b) => b.amount - a.amount);
    const amount = tasks.reduce((n, task) => n + task.amount, 0);
    const missing = tasks.reduce((n, task) => n + task.missing, 0);
    const unpriced = new Map<string, string>();
    if (missing) for (const { group } of tasks) {
      for (const { session } of group.members) {
        for (const model of session.task_models ?? []) {
          const id = model.model_id.trim();
          const key = canonicalModelId(id);
          if (model.unpriced_requests > 0 && key && !unpriced.has(key)) unpriced.set(key, id);
        }
      }
    }
    const ratio = amount / rule.limit;
    const level = ratio >= 1 - 1e-12 ? 2 : ratio >= (rule.warn ?? 80) / 100 - 1e-12 ? 1 : 0;
    const acknowledged = rule.acknowledged;
    const notify = level > 0 && !(acknowledged && acknowledged.from === period.from && acknowledged.level >= level);
    const forecast = rule.cycle === "month" ? monthlyForecast(period,
      tasks.flatMap(task => task.group.members.map(({ session }) => sessionIndex.get(session)!)),
      rule.currency, amount, rule.limit, missing) : null;
    return [{ rule, amount, missing, models: [...unpriced.values()], level, ratio, notify, forecast, tasks, from: period.from, to: period.to }];
  });
}

type State = {
  rules: Rule[]; usage: ReturnType<typeof budgetUsage>; busy: boolean; failed: boolean;
  save: (next: Rule[]) => boolean; reload: () => void; focus: string;
  price: (rule: Rule, model: string) => void;
};
const Context = createContext<State | null>(null);
export const useBudgets = () => useContext(Context);

export function budgetDestination(target: string, keys: string[], rules: Rule[]) {
  const index = keys.indexOf(target);
  const enabled = rules.filter(r => validRule(r) && r.background);
  // Missing, disabled, deleted or ambiguous rules only open the budget list.
  return index >= 0 && keys.lastIndexOf(target) === index && enabled.length === keys.length
    ? ruleKey(enabled[index]) : "list";
}

export function BudgetProvider({ children, onOpen, onPrice, target }: {
  children: ReactNode; onOpen: () => void; onPrice: (model: string) => void; target?: string;
}) {
  const { t, locale } = useI18n();
  const [rules, setRules] = useState(readRules);
  const [ledger, setLedger] = useState<Ledger>([null, null]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const [syncError, setSyncError] = useState(false);
  const [targets, setTargets] = useState<{ rules: Rule[]; keys: string[] }>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let current = true;
    const data = { rules: backgroundRules(rules), english: locale === "en" };
    pendingSync = pendingSync.then(() => invoke<string[]>("sync_budget_alerts", data))
      .then(keys => { if (current) { setSyncError(false); setTargets({ rules, keys }); } },
        () => { if (current) { setTargets(undefined); setSyncError(true); } });
    return () => { current = false; };
  }, [rules, locale, retry]);
  const [focus, setFocus] = useState("");
  const [refresh, setRefresh] = useState(0);
  const daily = rules.some(r => r.cycle === "day");
  const monthly = rules.some(r => r.cycle === "month");
  useEffect(() => {
    if (!daily && !monthly) return;
    let active = true;
    const stop = listen("zbar://pricing-updated", () => {
      if (!active) return;
      // Invalidate in-flight calculations made with the old price table.
      setLedger([null, null]);
      setRefresh(n => n + 1);
    }).catch(() => undefined);
    return () => { active = false; void stop.then(fn => fn?.()); };
  }, [daily, monthly]);
  useEffect(() => {
    if (!daily && !monthly) {
      setLedger([null, null]); setFailed(false); setBusy(false);
      return;
    }
    let active = true, pending = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      if (!active || pending || document.hidden) return;
      clearTimeout(timer);
      pending = true;
      setBusy(true);
      try {
        const result = await invoke<Ledger>("get_project_budgets", { daily, monthly });
        if (active) { setLedger(result); setFailed(false); }
      } catch {
        if (active) { setFailed(true); setLedger([null, null]); }
      } finally {
        pending = false;
        if (active) {
          setBusy(false);
          const now = new Date();
          const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
          timer = setTimeout(load, Math.min(300000, midnight.getTime() - now.getTime() + 500));
        }
      }
    };
    const visibility = () => {
      if (!document.hidden) {
        setLedger([null, null]);
        void load();
      }
    };
    timer = setTimeout(load, 0);
    document.addEventListener("visibilitychange", visibility);
    return () => { active = false; clearTimeout(timer); document.removeEventListener("visibilitychange", visibility); };
  }, [daily, monthly, refresh]);

  const usage = useMemo(() => budgetUsage(rules, ledger), [rules, ledger]);
  const save = (next: Rule[]) => {
    try { localStorage.setItem(STORAGE, JSON.stringify(next)); }
    catch { setStorageError(true); return false; }
    setStorageError(false);
    setRules(next);
    return true;
  };
  const alert = usage.filter(row => row.notify).sort((a, b) => b.ratio - a.ratio)[0];
  const destination = target === undefined ? focus :
    budgetDestination(target, targets?.rules === rules ? targets.keys : [], rules);
  return <Context.Provider value={{ rules, usage, busy, failed, save, focus: destination, reload: () => setRefresh(n => n + 1),
    price: (rule, model) => { setFocus(ruleKey(rule)); onPrice(model); } }}>
    {storageError && <div className="db-hintbar" role="alert">{t("dashboard.sessions.budget.storage")}</div>}
    {syncError && <div className="db-hintbar" role="alert">{t("dashboard.sessions.budget.syncError")}{" "}
      <button className="db-linkbtn" type="button" onClick={() => setRetry(n => n + 1)}>{t("common.retry")}</button>
    </div>}
    {alert && <div className="db-budget-alert" role="alert" data-level={alert.level}>
      <strong>{t(alert.level === 2 ? "dashboard.sessions.budget.over" : "dashboard.sessions.budget.near", { n: alert.rule.warn ?? 80 })}</strong>
      <span>{alert.rule.path} · {t(alert.rule.cycle === "day" ? "dashboard.sessions.budget.day" : "dashboard.sessions.budget.month")}
        {" · "}{formatTaskCost(alert.amount, alert.rule.currency)} / {formatTaskCost(alert.rule.limit, alert.rule.currency)}
        {alert.missing > 0 && " · " + t("dashboard.sessions.cost.missing", { n: alert.missing })}</span>
      <button type="button" className="db-linkbtn" onClick={() => {
        setFocus(ruleKey(alert.rule)); onOpen();
      }}>{t("dashboard.sessions.budget.view")}</button>
      <button type="button" className="db-linkbtn" onClick={() => save(rules.map(rule =>
        rule === alert.rule ? { ...rule, acknowledged: { from: alert.from, level: alert.level } } : rule
      ))}>{t("dashboard.sessions.budget.dismiss")}</button>
    </div>}
    {children}
  </Context.Provider>;
}
