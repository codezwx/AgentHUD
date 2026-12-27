import { AnalysisSelect } from "../AnalysisSelect";
import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../../i18n";
import type { LiveSession } from "../../types";
import type { Rule } from "./BudgetProvider";
import { budgetPath } from "./budgetPath";
import { SpendAttribution } from "./SpendAttribution";
import { monthlyForecast, type DailyCost } from "./budgetForecast";
import { formatTaskCost, groupTasks } from "./taskTimeline";

type Bin = DailyCost & { project?: string };
type Month = { from: number; to: number; days: DailyCost[]; daily: Bin[][]; sessions: LiveSession[] };

// Rebuild task ownership at each cutoff. A parent may not have appeared yet,
// and a session's last project at month-end may differ from its earlier one.
function ledgerAt(month: Month, end: number, rule: Rule) {
  const rows = new Map<LiveSession, Bin[]>();
  month.sessions.forEach((session, i) => {
    const bins = month.daily[i].filter(day => day.end <= end);
    if (!bins.length) return;
    let project: string | null = null;
    let usd = 0, cny = 0, requests = 0;
    for (const day of bins) {
      project = day.project ?? project;
      usd += day.usd;
      cny += day.cny;
      requests += day.requests;
    }
    rows.set({ ...session, project, started_at: bins[0].start, last_at: bins[bins.length - 1].end,
      requests, cost_usd: usd, cost_cny: cny, total_tokens: 0 }, bins);
  });
  const totals = new Map(month.days.filter(day => day.end <= end)
    .map(day => [day.start, { ...day, usd: 0, cny: 0, missing: 0, requests: 0 }]));
  const key = budgetPath(rule.path);
  const groups = groupTasks([...rows.keys()]).filter(group => budgetPath(group.root.project ?? "") === key);
  for (const group of groups) {
    for (const { session } of group.members) {
      for (const day of rows.get(session)!) {
        const total = totals.get(day.start)!;
        total.usd += day.usd;
        total.cny += day.cny;
        total.missing += day.missing;
        total.requests += day.requests;
      }
    }
  }
  const days = [...totals.values()];
  return {
    days, groups,
    amount: days.reduce((sum, d) => sum + d[rule.currency], 0),
    missing: days.reduce((sum, d) => sum + d.missing, 0),
    requests: days.reduce((sum, d) => sum + d.requests, 0),
  };
}

export function backtest(month: Month, rule: Rule) {
  const final = ledgerAt(month, month.to, rule);
  const rows = month.days.map(day => {
    const past = ledgerAt(month, day.start, rule);
    const { estimate } = monthlyForecast({
      from: month.from, to: day.start, days: past.days, daily: [past.days],
    }, [0], rule.currency, past.amount, rule.limit, past.missing);
    const actual = final.days.find(d => d.start === day.start)!;
    const error = estimate && !final.missing ? estimate.total - final.amount : null;
    const spike = !!estimate && !actual.missing && estimate.pace > 0 && actual[rule.currency] >= 2 * estimate.pace;
    return { day: day.start, estimate, actual, error, spike };
  });
  const errors = rows.flatMap(row => row.error == null ? [] : [row.error]);
  const mae = errors.length ? errors.reduce((sum, n) => sum + Math.abs(n), 0) / errors.length : null;
  const bias = errors.length ? errors.reduce((sum, n) => sum + n, 0) / errors.length : null;
  return { rows, final, samples: errors.length, mae, bias };
}

function months() {
  const now = new Date();
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - i - 1, 1);
    return { year: d.getFullYear(), month: d.getMonth() + 1 };
  });
}

export function BudgetBacktest({ rule }: { rule: Rule }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return <details className="db-backtest" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{t("dashboard.sessions.backtest.title")}</summary>
    {open && <Report rule={rule} />}
  </details>;
}

function Report({ rule }: { rule: Rule }) {
  const { t, locale } = useI18n();
  const [options] = useState(months);
  const [index, setIndex] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<Month | null>(null);
  const [failed, setFailed] = useState(false);
  const selected = options[index];
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      invoke<Month>("get_budget_backtest", selected)
        .then(value => { if (active) setData(value); })
        .catch(() => { if (active) setFailed(true); });
    }, 100);
    return () => { active = false; clearTimeout(timer); };
  }, [selected, attempt]);
  const report = useMemo(() => data && backtest(data, rule), [data, rule]);
  const [focus, setFocus] = useState<number>();
  const context = useMemo(() => {
    const row = report?.rows.find(r => r.day === focus);
    if (!row?.estimate || !data || !report || row.actual.missing || !row.actual.requests) return null;
    return { start: row.day, currency: rule.currency, days: row.estimate.days, pace: row.estimate.pace,
      spend: row.actual[rule.currency], before: ledgerAt(data, row.day, rule).groups, current: report.final.groups };
  }, [report, data, focus, rule]);
  const money = (n: number) => formatTaskCost(n, rule.currency);
  const signed = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "") + money(Math.abs(n));
  const dayLabel = (ts: number) => new Date(ts).toLocaleDateString(locale, { month: "short", day: "numeric" });
  const max = Math.max(0, ...report?.rows.map(r => Math.abs(r.error ?? 0)) ?? []);
  return <>
    <div className="db-ranking__filters">
      <AnalysisSelect name={t("dashboard.sessions.backtest.month")} value={String(index)}
        onChange={v => { setFocus(undefined); setData(null); setFailed(false); setIndex(Number(v)); }}
        options={options.map(({year,month},i) => ({value:String(i), label:year + "-" + String(month).padStart(2,"0")}))} />
      <button type="button" className="db-linkbtn" disabled={!data && !failed}
        onClick={() => { setFocus(undefined); setData(null); setFailed(false); setAttempt(n => n + 1); }}>
        {t("dashboard.sessions.backtest.retry")}
      </button>
    </div>
    <p>{t("dashboard.sessions.backtest.scope")}</p>
    {!report ? <p role="status">{failed ? t("dashboard.sessions.trend.error") : t("common.loading")}</p>
      : !report.final.requests ? <p role="status">{t("dashboard.sessions.backtest.empty")}</p>
      : <>
        <strong>{t("dashboard.sessions.backtest.total", { amount: report.final.missing === report.final.requests
          ? "—" : money(report.final.amount) + (report.final.missing ? "*" : "") })}</strong>
        {report.final.missing > 0 ? <p>{t("dashboard.sessions.backtest.missing", { n: report.final.missing })}</p>
          : report.mae == null || report.bias == null ? <p>{t("dashboard.sessions.backtest.short")}</p>
          : <p>{t("dashboard.sessions.backtest.score", { n: report.samples, mae: money(report.mae),
              bias: signed(report.bias), pct: report.final.amount ? (100 * report.mae / report.final.amount).toFixed(1) + "%" : "—" })}</p>}
        <p>{t("dashboard.sessions.backtest.legend")}</p>
        <div className="db-ranking__scroll">
          <table><thead><tr>
            <th>{t("dashboard.sessions.backtest.date")}</th>
            <th>{t("dashboard.sessions.backtest.projection")}</th>
            <th>{t("dashboard.sessions.backtest.error")}</th>
            <th>{t("dashboard.sessions.backtest.spend")}</th>
          </tr></thead>
          <tbody>{report.rows.map(({ day, estimate, error, actual, spike }) =>
            <tr key={day}>
              <td>{estimate && !actual.missing && actual.requests ?
                <button type="button" className="db-linkbtn" title={t("dashboard.sessions.spend.open")}
                  aria-expanded={focus === day} onClick={() => setFocus(focus === day ? undefined : day)}>
                  {dayLabel(day)}{spike && " · " + t("dashboard.sessions.backtest.spike")}
                </button> : dayLabel(day)}</td>
              <td>{estimate ? money(estimate.total) : "—"}</td>
              <td>{error == null ? "—" : <div className="db-backtest-error">
                <span><i style={{ width: (max ? 50 * Math.abs(error) / max : 0) + "%",
                  left: (max && error < 0 ? 50 + 50 * error / max : 50) + "%" }} /></span>
                {signed(error)}
              </div>}</td>
              <td>
                {actual.missing ? "—" : money(actual[rule.currency])}</td>
            </tr>)}</tbody>
          </table>
        </div>
        {context && <SpendAttribution key={context.start} context={context} />}
      </>}
  </>;
}
