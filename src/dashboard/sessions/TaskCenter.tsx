import { useMemo, useState } from "react";
import type { Currency, LiveSession } from "../../types";
import { formatTokensLocale } from "../../format";
import { useI18n } from "../../i18n";
import { sourceLabel } from "../logs/model";
import { Card } from "../primitives";
import { estimatedCost, groupTasks, projectName, stamp, targetName, type TaskGroup } from "./taskTimeline";
import { SessionPager } from "./SessionPager";
import "./taskCenter.css";

const copy = {
  zh: { scope: "本机 · Codex 和 Claude 按主任务合并子代理，其余来源按会话展示。速度为会话平均值，* 仅含已计价部分。",
    projects: "全部项目", unknown: "未标注项目", children: "子代理", requests: "次请求", tasks: "项任务",
    empty: "没有符合筛选条件的任务", missing: "缺少父会话", latest: "最近请求", average: "平均速度" },
  en: { scope: "Local · Codex and Claude include known subagents. Other sources show individual sessions. Speed is the session average. * Partial estimate.",
    projects: "All projects", unknown: "No project", children: "subagents", requests: "requests", tasks: "tasks",
    empty: "No matching tasks", missing: "Parent missing", latest: "Last request", average: "Average speed" },
};

export function centerGroups(sessions: LiveSession[]) {
  const groups = groupTasks(sessions);
  sessions.forEach((s, i) => {
    if (s.session_id && (s.source === "codex" || s.source === "claude")) return;
    groups.push({ root: s, key: JSON.stringify([s.source, s.session_id || i]),
      start: s.started_at, end: s.last_at, requests: s.requests, tokens: s.total_tokens,
      usd: s.cost_usd, cny: s.cost_cny, missing: false, members: [{ session: s, depth: 0 }] });
  });
  return groups.map(group => ({
    group, active: group.members.some(m => m.session.state === "running"),
    missing: group.members.reduce((n, m) => n + (m.session.unpriced_requests ?? 0), 0),
  })).sort((a,b) => Number(b.active) - Number(a.active) || b.group.end - a.group.end);
}

export function matchesTask(group: TaskGroup, query: string) {
  const term = query.trim().toLowerCase();
  return !term || group.members.some(({ session: s }) =>
    [s.title, s.session_id, s.model_id, s.project].some(v => v?.toLowerCase().includes(term)));
}

const size = 12;
type Props = { sessions: LiveSession[]; currency: Currency; open: (s: LiveSession) => void };

function MemberList({ group, open }: { group: TaskGroup; open: Props["open"] }) {
  const { locale } = useI18n();
  const [page,setPage] = useState(0);
  const pages = Math.ceil(group.members.length / size);
  const current = Math.min(page, pages - 1);
  return <div className="db-center__tree">
    {group.members.slice(current*size, (current+1)*size).map(({ session, depth }) =>
      <button type="button" key={session.session_id} className="db-center__member" onClick={() => open(session)}
        style={{ paddingInlineStart: 10 + Math.min(depth, 6)*14 }}>
        <span>{depth ? "↳ " : ""}{targetName(session)}</span>
        <span>{session.model_id} · {formatTokensLocale(session.total_tokens, locale)} tokens</span>
      </button>)}
    <SessionPager page={current} pages={pages} onChange={setPage} />
  </div>;
}

export function TaskCenter({ sessions, currency, open }: Props) {
  const { t, locale } = useI18n();
  const text = copy[locale];
  const [page,setPage] = useState(0);
  const [project,setProject] = useState("");
  const [source,setSource] = useState("");
  const [state,setState] = useState("");
  const [query,setQuery] = useState("");
  const [expanded,setExpanded] = useState("");
  const items = useMemo(() => centerGroups(sessions), [sessions]);
  const sources = useMemo(() => [...new Set(items.map(x => x.group.root.source))].sort(), [items]);
  const projects = useMemo(() => [...new Set(items.map(x => x.group.root.project).filter((v): v is string => !!v))].sort(), [items]);
  const visible = items.filter(({ group, active }) =>
    (!project || group.root.project === project) && (!source || group.root.source === source) &&
    (!state || (state === "active") === active) && matchesTask(group, query));
  const pages = Math.max(1, Math.ceil(visible.length / size));
  const current = Math.min(page, pages - 1);
  return <Card title={t("dashboard.sessions.tabCenter")} sub={text.scope}>
    <div className="db-ranking__filters db-center__filters" onChange={() => setPage(0)}>
      <select aria-label={t("dashboard.sessions.sourceAll")} value={source} onChange={e => setSource(e.target.value)}>
        <option value="">{t("dashboard.sessions.sourceAll")}</option>
        {sources.map(id => <option key={id} value={id}>{sourceLabel(id)}</option>)}
      </select>
      <select aria-label={text.projects} value={project} onChange={e => setProject(e.target.value)}>
        <option value="">{text.projects}</option>
        {projects.map(path => <option key={path} value={path}>{path}</option>)}
      </select>
      <select aria-label={t("dashboard.sessions.stateAll")} value={state} onChange={e => setState(e.target.value)}>
        <option value="">{t("dashboard.sessions.stateAll")}</option>
        <option value="active">{t("dashboard.sessions.metricRunning")}</option>
        <option value="idle">{t("dashboard.sessions.stateIdle")}</option>
      </select>
      <input className="db-search" type="search" aria-label={t("dashboard.sessions.search")}
        placeholder={t("dashboard.sessions.search")} value={query} onChange={e => setQuery(e.target.value)} />
      <span>{visible.length} {text.tasks}</span>
    </div>
    {!visible.length && <p>{text.empty}</p>}
    {visible.slice(current*size, (current+1)*size).map(({ group, active, missing }) => {
      const root = group.root;
      const show = expanded === group.key;
      return <article className="db-center__row" key={group.key}>
        <div className="db-center__head">
          <span data-active={active}>{t(active ? "dashboard.sessions.metricRunning" : "dashboard.sessions.stateIdle")}</span>
          <strong>{sourceLabel(root.source)}</strong>
          <span title={root.project ?? ""}>{projectName(root) || text.unknown}</span>
          {group.missing && <span>{text.missing}</span>}
          <b>{estimatedCost(group[currency], currency, missing)}</b>
        </div>
        <button type="button" className="db-linkbtn db-center__name" onClick={() => open(root)}
          title={root.session_id}>{targetName(root) || root.model_id || "—"}</button>
        <div className="db-center__stats">
          <span>{text.latest} {stamp(group.end)}</span><span>{group.requests} {text.requests}</span>
          <span>{formatTokensLocale(group.tokens,locale)} tokens</span>
          {root.speed_tps != null && <span>{text.average} {root.speed_tps.toFixed(1)} tok/s</span>}
          {group.members.length>1 && <button type="button" className="db-linkbtn" aria-expanded={show}
            onClick={() => setExpanded(show ? "" : group.key)}>{show ? "▾" : "▸"} {group.members.length-1} {text.children}</button>}
        </div>
        {show && <MemberList group={group} open={open} />}
      </article>;
    })}
    <SessionPager page={current} pages={pages} onChange={setPage} />
  </Card>;
}
