import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../../i18n";
import type { Currency, LiveSession } from "../../types";
import { projectCosts } from "./ProjectCosts";
import { formatTaskCost, groupTasks, stamp, targetName, type TaskGroup } from "./taskTimeline";
import { SessionPager, PICK_SIZE } from "./SessionPager";

type Day = { start: number; end: number; usd: number; cny: number; requests: number; missing: number };
type Period = { from: number; to: number; sessions: LiveSession[]; days: Day[]; daily: Day[][] };
type Amount = { amount: number; missing: number; requests: number };
type Project = ReturnType<typeof projectCosts>[number];
type Snapshot = [Period, Period];

function summarize(period: Period, currency: Currency) {
  const bySession = new Map(period.sessions.map((s, i) => [s, period.daily[i]]));
  return new Map(projectCosts(groupTasks(period.sessions), currency).map(project => {
    const days = period.days.map(d => ({ ...d, amount: 0 }));
    for (const { group } of project.tasks) {
      for (const { session } of group.members) {
        bySession.get(session)?.forEach((d, i) => {
          days[i].amount += d[currency];
          days[i].requests += d.requests;
          days[i].missing += d.missing;
        });
      }
    }
    return [project.path, { ...project, days }];
  }));
}

export function change(before?: Amount, after?: Amount) {
  if (before?.missing || after?.missing) return { delta: null, rate: null };
  const a = before?.amount ?? 0, b = after?.amount ?? 0;
  const delta = Math.abs(b - a) <= Number.EPSILON * 8 * Math.max(a, b) ? 0 : b - a;
  return { delta, rate: a > 0 ? 100 * delta / a : null };
}

function compare<T extends Amount>(old: Map<string, T>, current: Map<string, T>) {
  return [...new Set([...current.keys(), ...old.keys()])].map(key => {
    const before = old.get(key), after = current.get(key);
    return { key, before, after, ...change(before, after) };
  }).sort((a, b) => a.delta == null ? Number(b.delta != null) :
    b.delta == null ? -1 : b.delta - a.delta || a.key.localeCompare(b.key));
}

export function projectChanges([previous, current]: Snapshot, currency: Currency) {
  return compare(summarize(previous, currency), summarize(current, currency));
}

function tasks(project?: Project) {
  return new Map(project?.tasks.map(task => [task.group.key, task]));
}

type Props = { groups: TaskGroup[]; currency: Currency; windowHours: number; generatedAt: number;
  onView: (group: TaskGroup) => void };

export function ProjectTrends(props: Props) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return <details className="db-project-cost db-trends db-analysis-fold" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>{t("dashboard.sessions.trend.title")}</summary>
    {open && <TrendSnapshot key={props.windowHours} {...props} />}
  </details>;
}

function TrendSnapshot({ groups, currency, windowHours, generatedAt, onView }: Props) {
  const { t } = useI18n();
  const [end, setEnd] = useState(generatedAt);
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<Snapshot | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [page, setPage] = useState(0);
  useEffect(() => {
    let active = true;
    invoke<Snapshot>("get_project_trends", { windowHours, endMs: end })
      .then(result => { if (active) setData(result); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [windowHours, end, attempt]);
  const rows = useMemo(() => data ? projectChanges(data, currency) : [], [data, currency]);
  const live = useMemo(() => new Map(groups.map(g => [g.key, g])), [groups]);
  const index = rows.findIndex(row => row.key === selected);
  const active = rows[index];
  const pages = Math.ceil(rows.length / PICK_SIZE);
  const current = index >= 0 ? Math.floor(index / PICK_SIZE) : Math.max(0, Math.min(page, pages - 1));
  const label = (path: string) => path || t("dashboard.sessions.noProject");
  const amount = (row?: Amount) => row?.missing && row.missing >= row.requests ? "—" :
    formatTaskCost(row?.amount ?? 0, currency) + (row?.missing ? "*" : "");
  const cells = ({ before, after, delta, rate }: ReturnType<typeof compare<Amount>>[number]) =>
    <><td>{amount(before)}</td><td>{amount(after)}</td>
      <td>{delta == null ? "—" : (delta > 0 ? "+" : delta < 0 ? "−" : "") + formatTaskCost(Math.abs(delta), currency)}</td>
      <td>{rate == null ? "—" : (rate > 0 ? "+" : "") + rate.toFixed(1) + "%"}</td></>;
  const header = (name: string) => <thead><tr><th>{name}</th>
    <th>{t("dashboard.sessions.trend.before")}</th><th>{t("dashboard.sessions.trend.after")}</th>
    <th>{t("dashboard.sessions.trend.delta")}</th><th>%</th></tr></thead>;
  const days = active && data ? data.flatMap((period, i) =>
    (i ? active.after : active.before)?.days ?? period.days.map(d => ({ ...d, amount: 0 }))) : [];
  const max = Math.max(0, ...days.map(d => d.amount));
  return <>
    <div className="db-compare__links">
      <button type="button" className="db-linkbtn" disabled={!failed && !data} onClick={() => {
        setFailed(false); setData(null); setEnd(generatedAt); setAttempt(n => n + 1);
      }}>{t("dashboard.sessions.trend.refresh")}</button>
      {!data && <span role="status">{failed ? t("dashboard.sessions.trend.error") : t("common.loading")}</span>}
    </div>
    {data && <>
      <p>{t("dashboard.sessions.trend.before")} · {stamp(data[0].from)} – {stamp(data[0].to)}
        {" · "}{t("dashboard.sessions.trend.after")} · {stamp(data[1].from)} – {stamp(data[1].to)}</p>
      <p>{t("dashboard.sessions.trend.scope")}</p>
      <SessionPager page={current} pages={pages} onChange={n => { setSelected(undefined); setPage(n); }} />
      {!rows.length ? <p>{t("dashboard.sessions.tasks.empty")}</p> :
        <div className="db-ranking__scroll"><table>{header(t("dashboard.sessions.project.name"))}
          <tbody>{rows.slice(current * PICK_SIZE, (current + 1) * PICK_SIZE).map(row =>
            <tr key={row.key}><td><button type="button" className="db-linkbtn" aria-expanded={selected === row.key}
              onClick={() => { setPage(current); setSelected(selected === row.key ? undefined : row.key); }}>
              {label(row.key)}</button></td>{cells(row)}</tr>)}</tbody>
        </table></div>}
      {active && <section className="db-project-detail">
        <strong>{label(active.key)} · {t("dashboard.sessions.trend.daily")}</strong>
        {days.map(day => <div className="db-trends__bar" key={day.start}>
          <span>{t(day.start < data[1].from ? "dashboard.sessions.trend.before" : "dashboard.sessions.trend.after")}
            {" · "}{stamp(day.start)} – {stamp(day.end)}</span>
          <span><i style={{ width: (max ? 100 * day.amount / max : 0) + "%" }} /></span>
          <span>{amount(day)}</span>
        </div>)}
        <div className="db-ranking__scroll"><table>{header(t("dashboard.sessions.colModel"))}
          <tbody>
            <tr><td>{t("dashboard.sessions.cost.agents")}</td>{cells({
              before: active.before?.agents, after: active.after?.agents, key: "agents",
              ...change(active.before?.agents, active.after?.agents),
            })}</tr>
            {compare(active.before?.models ?? new Map<string, Amount>(), active.after?.models ?? new Map<string, Amount>())
              .map(row => <tr key={row.key}><td>{row.key || t("dashboard.sessions.cost.unknown")}</td>{cells(row)}</tr>)}
          </tbody>
        </table></div>
        <strong>{t("dashboard.sessions.trend.tasks")}</strong>
        <div className="db-ranking__scroll"><table>{header(t("dashboard.sessions.rank.task"))}
          <tbody>{compare(tasks(active.before), tasks(active.after)).slice(0, 10).map(row => {
            const group = (row.after ?? row.before)!.group;
            const target = row.after && live.get(row.key);
            const name = targetName(group.root);
            return <tr key={row.key}><td>{target && (target.root.project || "") === active.key ?
              <button type="button" className="db-linkbtn" onClick={() => onView(target)}>{name}</button> : name}
            </td>{cells(row)}</tr>;
          })}</tbody>
        </table></div>
      </section>}
    </>}
  </>;
}
