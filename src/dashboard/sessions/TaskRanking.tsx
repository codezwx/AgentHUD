import { useMemo, useState } from "react";
import { useI18n } from "../../i18n";
import type { Currency } from "../../types";
import { sourceLabel } from "../logs/model";
import { SessionPager, PICK_SIZE } from "./SessionPager";
import {
  formatTaskCost, stamp, targetName, taskCacheRate, taskRetryStats, type TaskGroup,
} from "./taskTimeline";

type Metric = "cost" | "retries" | "cache";
const initial = { project: "", source: "", model: "", metric: "cost" as Metric, ascending: false };

export function rankingData(groups: TaskGroup[], currency: Currency) {
  const projects = new Set<string>();
  const models = new Set<string>();
  const sources = new Set<TaskGroup["root"]["source"]>();
  const rows = groups.map(group => {
    const { project, source } = group.root;
    if (project) projects.add(project);
    sources.add(source);
    const used = new Set<string>();
    let missing = 0;
    for (const { session } of group.members) {
      missing += session.unpriced_requests ?? 0;
      for (const { model_id } of session.task_models ?? []) {
        if (model_id) {
          used.add(model_id);
          models.add(model_id);
        }
      }
    }
    const retry = taskRetryStats(group.members);
    const amount = currency === "usd" ? group.usd : group.cny;
    return {
      group, used, missing, amount,
      cost: missing ? null : amount,
      retries: retry.supported ? retry.total.retries : null,
      cache: taskCacheRate(group),
    };
  });
  return { rows, projects: [...projects].sort(), models: [...models].sort(), sources: [...sources].sort() };
}

export function rankTasks(rows: ReturnType<typeof rankingData>["rows"], filters: typeof initial) {
  const { project, source, model, metric, ascending } = filters;
  return rows.filter(({ group, used }) =>
    (!project || group.root.project === project) &&
    (!source || group.root.source === source) &&
    (!model || used.has(model))
  ).sort((a, b) => {
    const x = a[metric], y = b[metric];
    // Keep the timeline's most-recent-first order for ties. Unknowns always follow ranked rows.
    if (x == null || y == null) return Number(x == null) - Number(y == null);
    return ascending ? x - y : y - x;
  });
}

export function TaskRanking({ groups, currency, pair, onView, onPair }: {
  groups: TaskGroup[];
  currency: Currency;
  pair: string[];
  onView: (group: TaskGroup) => void;
  onPair: (group: TaskGroup, next: string[]) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [filters, setFilters] = useState(initial);
  const [page, setPage] = useState(0);
  const data = useMemo(() => open ? rankingData(groups, currency) : null, [open, groups, currency]);
  const rows = useMemo(() => data ? rankTasks(data.rows, filters) : [], [data, filters]);
  const pages = Math.ceil(rows.length / PICK_SIZE);
  const current = Math.min(page, Math.max(0, pages - 1));
  const start = current * PICK_SIZE;
  const update = (change: Partial<typeof initial>) => {
    setFilters({ ...filters, ...change });
    setPage(0);
  };
  const base = groups.find(group => group.key === pair[0]);
  const select = (key: "source" | "model" | "project", label: string, options: string[]) => (
    <select aria-label={label} value={filters[key]} onChange={e => update({ [key]: e.target.value })}>
      <option value="">{label}</option>
      {filters[key] && !options.includes(filters[key]) && <option disabled value={filters[key]}>{filters[key]}</option>}
      {options.map(value => <option key={value} value={value}>
        {key === "source" ? sourceLabel(value) : value}
      </option>)}
    </select>
  );
  const headers = [
    ["cost", t("dashboard.sessions.cost.estimate")],
    ["retries", t("dashboard.sessions.cost.retryAttempts")],
    ["cache", t("dashboard.sessions.compare.cache")],
  ] as const;
  return <details className="db-ranking" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{t("dashboard.sessions.rank.title")}</summary>
    {data && <>
      <div className="db-ranking__filters">
        {select("project", t("dashboard.sessions.rank.projects"), data.projects)}
        {select("model", t("dashboard.sessions.rank.models"), data.models)}
        {select("source", t("dashboard.sessions.rank.sources"), data.sources)}
        <button className="db-linkbtn" type="button" onClick={() => update(initial)}>{t("dashboard.sessions.rank.reset")}</button>
        <span role="status">{t("dashboard.sessions.rank.count", { n: rows.length, total: groups.length })}</span>
      </div>
      <p>{t("dashboard.sessions.rank.scope")}</p>
      {base && <p>A · {targetName(base.root)} · {stamp(base.end)}</p>}
      {rows.length === 0 ? <p>{t("dashboard.sessions.rank.empty")}</p> : <>
        <div className="db-ranking__scroll">
          <table>
            <thead><tr>
              <th>#</th><th>{t("dashboard.sessions.rank.task")}</th>
              {headers.map(([metric, label]) => {
                const active = filters.metric === metric;
                return <th key={metric} aria-sort={active ? filters.ascending ? "ascending" : "descending" : undefined}>
                  <button type="button" className="db-linkbtn"
                    onClick={() => update({ metric, ascending: active ? !filters.ascending : metric === "cache" })}>
                    {label}{active ? filters.ascending ? " ↑" : " ↓" : " ↕"}
                  </button>
                </th>;
              })}
              <th>{t("dashboard.sessions.rank.compare")}</th>
            </tr></thead>
            <tbody>
              {rows.slice(start, start + PICK_SIZE).map((row, index) => {
                const { group, amount, missing, retries, cache } = row;
                const name = targetName(group.root);
                const isBase = base === group;
                return <tr key={group.key}>
                  <td>{row[filters.metric] == null ? "—" : start + index + 1}</td>
                  <td>
                    <button className="db-linkbtn" type="button" onClick={() => onView(group)}>{name}</button>
                    <small>{sourceLabel(group.root.source)} · {stamp(group.end)}</small>
                  </td>
                  <td>{missing > 0 && missing >= group.requests ? "—" : formatTaskCost(amount, currency)}
                    {missing > 0 && <small>{t("dashboard.sessions.cost.missing", { n: missing })}</small>}
                  </td>
                  <td>{retries ?? "—"}</td>
                  <td>{cache == null ? "—" : cache.toFixed(1) + "%"}</td>
                  <td>
                    <button type="button" className="db-btn db-btn--sm" aria-pressed={isBase}
                      aria-label={t("dashboard.sessions.rank.set", { name, slot: "A" })}
                      disabled={isBase} onClick={() => onPair(group, [group.key])}>A</button>
                    <button type="button" className="db-btn db-btn--sm" aria-pressed={pair[1] === group.key}
                      aria-label={t("dashboard.sessions.rank.set", { name, slot: "B" })}
                      disabled={!base || isBase} onClick={() => base && onPair(group, [base.key, group.key])}>B</button>
                  </td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>
        <SessionPager page={current} pages={pages} onChange={setPage} />
      </>}
    </>}
  </details>;
}
