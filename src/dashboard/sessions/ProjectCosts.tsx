import { useMemo, useState } from "react";
import { useI18n } from "../../i18n";
import type { Currency, LiveSession, TaskRequest } from "../../types";
import { sourceLabel } from "../logs/model";
import { PICK_SIZE, SessionPager } from "./SessionPager";
import { formatTaskCost, stamp, targetName, taskRequestCost, taskTopRequests, type TaskGroup } from "./taskTimeline";

function totals() {
  return { amount: 0, requests: 0, tokens: 0, missing: 0 };
}
type Totals = ReturnType<typeof totals>;
type Task = Totals & { group: TaskGroup };
type Project = Totals & { path: string; tasks: Task[]; agents: Totals; models: Map<string, Totals>; incomplete: number };

function add(target: Totals, value: Totals) {
  target.amount += value.amount;
  target.requests += value.requests;
  target.tokens += value.tokens;
  target.missing += value.missing;
}

function byCost(a: Totals, b: Totals) {
  return b.amount - a.amount || a.missing - b.missing;
}

/** Each task belongs to its root project. Role and model totals overlap the task total. */
export function projectCosts(groups: TaskGroup[], currency: Currency) {
  const projects = new Map<string, Project>();
  const cost = (row: Pick<LiveSession, "cost_usd" | "cost_cny" | "requests" | "total_tokens" | "unpriced_requests">) => ({
    amount: currency === "usd" ? row.cost_usd : row.cost_cny,
    requests: row.requests, tokens: row.total_tokens, missing: row.unpriced_requests ?? 0,
  });
  for (const group of groups) {
    const path = group.root.project || "";
    let project = projects.get(path);
    if (!project) {
      project = { ...totals(), path, tasks: [], agents: totals(), models: new Map(), incomplete: 0 };
      projects.set(path, project);
    }
    const task = { ...totals(), group };
    for (const { session, depth } of group.members) {
      const part = cost(session);
      add(task, part);
      if (depth > 0) add(project.agents, part);
      const models = session.task_models ?? [];
      if (models.reduce((n, model) => n + model.requests, 0) !== session.requests) {
        project.incomplete++;
        continue;
      }
      for (const model of models) {
        const entry = project.models.get(model.model_id) ?? totals();
        add(entry, cost(model));
        project.models.set(model.model_id, entry);
      }
    }
    add(project, task);
    project.tasks.push(task);
  }
  return [...projects.values()].sort(byCost);
}

type Actions = {
  onView: (group: TaskGroup) => void;
  onPick: (group: TaskGroup, session: LiveSession, request: TaskRequest) => void;
};

function Amount({ row, currency }: { row: Totals; currency: Currency }) {
  const { t } = useI18n();
  return <>
    {row.missing && row.missing >= row.requests ? "—" : formatTaskCost(row.amount, currency)}
    {row.missing > 0 && <small>{t("dashboard.sessions.cost.missing", { n: row.missing })}</small>}
  </>;
}

function ProjectDetail({ project, currency, onView, onPick }: Actions & { project: Project; currency: Currency }) {
  const { t, locale } = useI18n();
  const [page, setPage] = useState(0);
  const tasks = useMemo(() => [...project.tasks].sort(byCost), [project]);
  const models = useMemo(() => [...project.models].sort((a, b) => byCost(a[1], b[1])), [project]);
  const pages = Math.ceil(tasks.length / PICK_SIZE);
  const current = Math.min(page, pages - 1);
  return <section className="db-project-detail">
    <strong>{project.path || t("dashboard.sessions.noProject")}</strong>
    {project.incomplete > 0 && <p>{t("dashboard.sessions.project.incomplete", { n: project.incomplete })}</p>}
    {!!models.length && <div className="db-ranking__scroll">
      <table>
        <thead><tr>
          <th>{t("dashboard.sessions.colModel")}</th>
          <th>{t("dashboard.sessions.colRequests")}</th>
          <th>Tokens</th>
          <th>{t("dashboard.sessions.cost.knownSubtotal")}</th>
        </tr></thead>
        <tbody>{models.map(([name, row]) => <tr key={name}>
          <td>{name || t("dashboard.sessions.cost.unknown")}</td>
          <td>{row.requests.toLocaleString(locale)}</td>
          <td>{row.tokens.toLocaleString(locale)}</td>
          <td><Amount row={row} currency={currency} /></td>
        </tr>)}</tbody>
      </table>
    </div>}
    <strong>{t("dashboard.sessions.project.tasks")}</strong>
    <SessionPager page={current} pages={pages} onChange={setPage} />
    {tasks.slice(current * PICK_SIZE, (current + 1) * PICK_SIZE).map(task => {
      const { group } = task;
      const top = taskTopRequests(group.members);
      return <div className="db-project-task" key={group.key}>
        <div className="db-compare__links">
          <button className="db-linkbtn" type="button" onClick={() => onView(group)}>
            {targetName(group.root)}
          </button>
          <span>{sourceLabel(group.root.source)} · {stamp(group.end)}</span>
          <span><Amount row={task} currency={currency} /></span>
        </div>
        {!!top.items.length && <div className="db-compare__links">
          {t("dashboard.sessions.cost.topTitle")}
          {top.items.map(({ key, session, request, depth }) =>
            <button key={key} type="button" className="db-linkbtn" onClick={() => onPick(group, session, request)}>
              {depth > 0 && t("dashboard.sessions.tasks.agent") + " · "}
              {request.model_id || t("dashboard.sessions.cost.unknown")} · {stamp(request.ts)} · {taskRequestCost(request, currency)}
            </button>)}
        </div>}
        {top.partialCandidates && <small>{t("dashboard.sessions.cost.topPartial")}</small>}
      </div>;
    })}
  </section>;
}

export function ProjectCosts({ groups, currency, onView, onPick }: Actions & { groups: TaskGroup[]; currency: Currency }) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const projects = useMemo(() => open ? projectCosts(groups, currency) : [], [open, groups, currency]);
  const label = (p: Project) => p.path || t("dashboard.sessions.noProject");
  const match = query.trim().toLowerCase();
  const filtered = match ? projects.filter(p => label(p).toLowerCase().includes(match)) : projects;
  const index = filtered.findIndex(p => p.path === selected);
  const pages = Math.ceil(filtered.length / PICK_SIZE);
  const current = index >= 0 ? Math.floor(index / PICK_SIZE) : Math.max(0, Math.min(page, pages - 1));
  const start = current * PICK_SIZE;
  return <details className="db-project-cost" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{t("dashboard.sessions.project.title")}</summary>
    {open && <>
      <p>{t("dashboard.sessions.project.scope")}</p>
      <input type="search" value={query} aria-label={t("dashboard.sessions.project.search")}
        placeholder={t("dashboard.sessions.project.search")} onChange={e => {
          setQuery(e.target.value); setSelected(null); setPage(0);
        }} />
      <SessionPager page={current} pages={pages} onChange={next => { setSelected(null); setPage(next); }} />
      {!filtered.length ? <p role="status">{t("dashboard.sessions.project.empty")}</p> :
        <div className="db-ranking__scroll">
          <table>
            <thead><tr>
              <th>{t("dashboard.sessions.project.name")}</th>
              <th>{t("dashboard.sessions.rank.task")}</th>
              <th>Tokens</th>
              <th>{t("dashboard.sessions.cost.knownSubtotal")}</th>
              <th>{t("dashboard.sessions.cost.agents")}</th>
            </tr></thead>
            <tbody>{filtered.slice(start, start + PICK_SIZE).map(p => <tr key={p.path}>
              <td><button className="db-linkbtn" type="button" aria-expanded={p.path === selected}
                onClick={() => { setPage(current); setSelected(p.path === selected ? null : p.path); }}>
                {label(p)}
              </button></td>
              <td>{p.tasks.length.toLocaleString(locale)}</td>
              <td>{p.tokens.toLocaleString(locale)}</td>
              <td><Amount row={p} currency={currency} /></td>
              <td><Amount row={p.agents} currency={currency} /></td>
            </tr>)}</tbody>
          </table>
        </div>}
      {index >= 0 && <ProjectDetail key={selected} project={filtered[index]} currency={currency}
        onView={onView} onPick={onPick} />}
    </>}
  </details>;
}
