import { AnalysisSelect } from "../AnalysisSelect";
import type { Archive } from "./TaskHistory";
import { TaskAlerts } from "./TaskAlerts";
import { useEffect, useLayoutEffect, useRef, type RefObject, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { Currency, LiveSession } from "../../types";
import { sessionTokens } from "./sessionTokens";
import { useI18n } from "../../i18n";
import { sourceLabel } from "../logs/model";
import { Card } from "../primitives";
import { estimatedCost, groupTasks, projectName, stamp, targetName, type TaskGroup } from "./taskTimeline";
import { SessionPager } from "./SessionPager";
import { Metric } from "./SessionMetric";
import { clueKinds, taskClues } from "./taskEfficiency";
import "./taskCenter.css";

const copy = {
  zh: { scope: "本机 · Codex 和 Claude 按主任务合并子代理，其余来源按会话展示。速度为会话平均值，* 仅含已计价部分。",
    clues: "全部效率线索", cache: "缓存命中下降", growth: "上下文增长", retry: "重试次数", agents: "子代理费用",
    criteria: "对比同一会话前后两段，每段至少 2 个样本。标出命中率下降 ≥20 个百分点、平均输入增长 ≥50% 且增加 ≥4096 tokens 的最大变化。重试和子代理费用按任务汇总，点选查看贡献最大的会话。缺价时隐藏子代理费用和占比。",
    signals: "最近 32 个可定位的 Codex / Claude 主任务按日志事件标记。其余按近期请求显示，空闲不代表已完成。",
    waiting: "等待回答", error: "请求出错", interrupted: "已中断", done: "本轮已结束", minutes: "分钟",
    projects: "全部项目", unknown: "未标注项目", children: "子代理", requests: "次请求", tasks: "项任务",
    empty: "没有符合筛选条件的任务", missing: "缺少父会话", latest: "最近请求", average: "平均速度" },
  en: { scope: "Local · Codex and Claude include known subagents. Other sources show individual sessions. Speed is the session average. * Partial estimate.",
    clues: "All efficiency signals", cache: "Cache hit drop", growth: "Context growth", retry: "Retries", agents: "Agent cost",
    criteria: "Largest within-session changes across halves with ≥2 samples each. Hit rate down ≥20 pp or mean input up ≥50% and ≥4096 tokens. Retry and agent cost totals link to the largest contributor. Agent totals require complete prices.",
    signals: "Events cover the latest 32 identifiable Codex / Claude tasks. Others show recent activity. Idle does not imply completion.",
    waiting: "Awaiting input", error: "Request error", interrupted: "Interrupted", done: "Turn ended", minutes: "min",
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
    [s.title, s.session_id, s.model_id, s.project, s.source, ...(s.task_models ?? []).map(m=>m.model_id)].some(v => v?.toLowerCase().includes(term)));
}

const size = 12;
const defaults = { minTokens:"",maxTokens:"",minCost:"",maxCost:"",from:"",to:"",sort:"" };
type Props = { archive?: Archive|null; view?: RefObject<CenterView | null>; sessions: LiveSession[]; currency: Currency; now: number; windowHours?: number; open: (s: LiveSession) => void };
const states = ["waiting", "error", "interrupted", "done"] as const;
type Signal = typeof states[number];
type Signals = Record<string, [Signal, number]>;
export type CenterView = {
  page: number; project: string; source: string; state: string; clue: string; query: string;
  ranges: typeof defaults; compact: boolean; expanded: string; memberPage: number; top: number; signals: Signals;
};

export function centerSignals<T extends ReturnType<typeof centerGroups>[number]>(items: T[], signals: Signals, now: number) {
  return items.map(item => {
    const { root } = item.group;
    const event = root.task_key && signals[root.task_key];
    // An older terminal event cannot describe a new request. Allow small
    // ordering differences when the client writes usage at turn completion.
    const valid = event && states.includes(event[0]) && event[1] >= root.last_at - 2000 && event[1] <= now;
    const status: Signal | "active" | "idle" = valid ? event[0] : item.active ? "active" : "idle";
    const minutes = valid && status === "waiting" ? Math.floor((now-event[1])/60000) : 0;
    const priority = status === "waiting" ? 0 : status === "error" ? 1 : status === "active" ? 2 : 3;
    return { ...item, status, minutes, priority };
  }).sort((a,b) => a.priority-b.priority || b.minutes-a.minutes || b.group.end-a.group.end);
}

function MemberList({ group, currency, missing, open, page, setPage }: {
  group: TaskGroup; currency: Currency; missing: number; open: Props["open"]; page: number; setPage: (n: number) => void;
}) {
  const { locale } = useI18n();
  const zh = locale === "zh";
  const pages = Math.ceil(group.members.length / size);
  const current = Math.min(page, pages - 1);
  return <div className="db-center__tree">
    {group.members.slice(current*size, (current+1)*size).map(({ session, depth }) => {
      const amount = currency === "usd" ? session.cost_usd : session.cost_cny;
      const tokenShare = group.tokens ? session.total_tokens / group.tokens * 100 : null;
      const costShare = !missing && group[currency] ? amount / group[currency] * 100 : null;
      const role = depth ? (zh ? "子代理 L" : "Agent L") + depth : group.missing ? copy[locale].missing : zh ? "主任务" : "Root";
      return <button type="button" key={session.session_id} className="db-center__member" onClick={() => open(session)}
        title={session.session_id} style={{ paddingInlineStart: 10 + Math.min(depth, 6)*14 }}>
        <span>{depth ? "↳ " : ""}<b>{role} · {session.session_id.slice(-6)}</b> {targetName(session)}</span>
        <span title={session.total_tokens.toLocaleString() + " tokens"}>{session.model_id} · {sessionTokens(session.total_tokens)} tokens
          {tokenShare != null && " (" + tokenShare.toFixed(1) + "%)"}
          {" · "}{estimatedCost(amount, currency, session.unpriced_requests)}
          {costShare != null && " (" + costShare.toFixed(1) + "%)"}</span>
        {tokenShare != null && <span className="db-center__bar" aria-hidden="true"><i style={{ width: tokenShare + "%" }} /></span>}
      </button>;
    })}
    <SessionPager page={current} pages={pages} onChange={setPage} />
  </div>;
}

export function TaskCenter({ archive, sessions, currency, open, now, windowHours, view }: Props) {
  const { t, locale } = useI18n();
  const text = copy[locale];
  const [restored] = useState(() => view?.current);
  const anchor = useRef<HTMLDivElement>(null);
  const [memberPage,setMemberPage] = useState(restored?.memberPage ?? 0);
  const [compact, setCompact] = useState(restored?.compact ?? false);
  const [page,setPage] = useState(restored?.page ?? 0);
  function filter(setter: (value:string) => void) {
    return (value:string) => { setter(value); setPage(0); };
  }
  const zh = locale==="zh";
  const [ranges,setRanges] = useState(restored?.ranges ?? defaults);
  const range = (key:keyof typeof defaults, value:string) => {setRanges({...ranges,[key]:value});setPage(0);};
  const advanced = Object.values(ranges).some(Boolean);
  const [project,setProject] = useState(restored?.project ?? "");
  const [source,setSource] = useState(restored?.source ?? "");
  const [state,setState] = useState(restored?.state ?? "");
  const [clue,setClue] = useState(restored?.clue ?? "");
  const [query,setQuery] = useState(restored?.query ?? "");
  const [expanded,setExpanded] = useState(restored?.expanded ?? "");
  const items = useMemo(() => centerGroups(sessions).map(item => ({
    ...item, clues: taskClues(item.group, currency),
  })), [sessions, currency]);
  const [signals,setSignals] = useState<Signals>(restored?.signals ?? {});
  useLayoutEffect(() => {
    if (view) view.current = { ranges, page, project, source, state, clue, query, expanded,
      compact, memberPage, signals, top: view.current?.top ?? 0 };
  }, [ranges, view, page, project, source, state, clue, query, expanded, compact, memberPage, signals]);
  useLayoutEffect(() => {
    const main = anchor.current?.closest(".db-main");
    if (!view || !main) return;
    if (restored) main.scrollTop = restored.top;
    const remember = () => { if (view.current) view.current.top = main.scrollTop; };
    main.addEventListener("scroll", remember);
    return () => main.removeEventListener("scroll", remember);
  }, [view, restored]);
  useEffect(() => {
    let current = true;
    const targets = items.filter(({ group: g }) => g.root.task_key && !g.missing &&
      (g.root.source === "codex" || g.root.source === "claude"))
      .sort((a,b) => b.group.end - a.group.end).slice(0,32)
      .map(({ group: { root: s } }) => [s.source, s.session_id, s.task_key]);
    if (!targets.length) { setSignals({}); return; }
    void invoke<Signals>("get_task_signals", { targets, asOf:archive ? now : null })
      .then(data => { if (current) setSignals(data); })
      .catch(() => { if (current) setSignals({}); });
    return () => { current = false; };
  }, [items, now, archive]);
  const labeled = useMemo(() => centerSignals(items, signals, now), [items, signals, now]);
  const sources = useMemo(() => [...new Set(items.map(x => x.group.root.source))].sort(), [items]);
  const projects = useMemo(() => [...new Set(items.map(x => x.group.root.project).filter((v): v is string => !!v))].sort(), [items]);
  // Apply each facet to all the other facets, never just the current page.
  const hits = useMemo(()=>archive?.term ? new Set(archive.matches) : null,[archive]);
  function inRange(item: typeof labeled[number]) {
    const {group, missing, status} = item;
    if (hits && !group.members.some(m=>m.session.task_key && hits.has(m.session.task_key))) return false;
    if (!advanced) return true;
    if ((ranges.minTokens && group.tokens<+ranges.minTokens) || (ranges.maxTokens && group.tokens>+ranges.maxTokens)) return false;
    if ((ranges.minCost || ranges.maxCost) && missing) return false;
    if ((ranges.minCost && group[currency]<+ranges.minCost) || (ranges.maxCost && group[currency]>+ranges.maxCost)) return false;
    if (ranges.from || ranges.to) {
      const event = group.root.task_key && signals[group.root.task_key];
      if (status!=="done" || !event) return false;
      const time = new Date(event[1]).toTimeString().slice(0,5);
      if ((ranges.from && time<ranges.from) || (ranges.to && time>ranges.to)) return false;
    }
    return true;
  }
  const scoped = labeled.filter(item=>inRange(item)).filter(({ group }) =>
    (!project || group.root.project === project) && (!source || group.root.source === source) && matchesTask(group, query));
  const byClue = scoped.filter(v => !clue || v.clues.some(c => c.kind === clue));
  const byState = scoped.filter(v => !state || v.status === state);
  const visible = byClue.filter(v => !state || v.status === state);
  if (ranges.sort) {
    const value = (g:TaskGroup)=>ranges.sort==="cost"?g[currency]:ranges.sort==="tokens"?g.tokens:g.end;
    visible.sort((a,b)=>value(b.group)-value(a.group));
  }
  const totals = { tokens: 0, requests: 0, sessions: 0, cost: 0, missing: 0, active: 0 };
  for (const { group, missing, status } of visible) {
    totals.tokens += group.tokens;
    totals.requests += group.requests;
    totals.sessions += group.members.length;
    totals.cost += group[currency];
    totals.missing += missing;
    if (status === "active") totals.active++;
  }
  const filtered = !!(advanced || source || project || state || clue || query.trim());
  const pages = Math.max(1, Math.ceil(visible.length / size));
  const current = Math.min(page, pages - 1);
  return <>
    <div ref={anchor} className="db-metrics db-sessions__metrics db-center__metrics">
      <Metric label={t("dashboard.sessions.metricRunning")} value={String(totals.active)}
        sub={visible.length + " " + text.tasks} />
      <Metric label={t("dashboard.sessions.metricTokens")} value={sessionTokens(totals.tokens)}
        title={totals.tokens.toLocaleString()} sub={archive ? archive.day : windowHours ? t("dashboard.sessions.windowOption", { hours: windowHours }) : undefined} />
      <Metric label={t("dashboard.sessions.metricRequests")} value={totals.requests.toLocaleString()}
        sub={t("dashboard.sessions.metricSessions") + " " + totals.sessions} />
      <Metric label={t("dashboard.sessions.metricCost")} value={estimatedCost(totals.cost, currency, totals.missing)}
        title={totals.missing ? t("dashboard.sessions.cost.partial", { n: totals.missing }) : undefined}
        sub={totals.missing ? t("dashboard.sessions.cost.missing", { n: totals.missing }) :
          filtered ? (locale === "zh" ? "筛选结果" : "Filtered tasks") : text.projects} />
    </div>
    <Card title={t("dashboard.sessions.tabCenter")} hint={text.scope} className="db-center-card">
    {!archive && <TaskAlerts projects={projects} />}
    <div className="db-center__attention" role="group" aria-label={locale === "zh" ? "优先处理" : "Needs attention"}>
      {(["waiting", "error"] as const).map(kind => {
        const count = byClue.filter(v => v.status === kind).length;
        return <button type="button" key={kind} className="db-btn" data-status={kind}
          disabled={!count && state !== kind} aria-pressed={state === kind}
          onClick={() => { setState(state === kind ? "" : kind); setPage(0); }}>
          {text[kind]} · {count}
        </button>;
      })}
      <span>{ranges.sort ? "" : locale === "zh" ? "等待最久的任务优先，其次为出错任务" : "Longest waits first, then errors"}</span>
    </div>
    <div className="db-center__filters">
      <AnalysisSelect name={text.projects} value={project} active={!!project} onChange={filter(setProject)}
        options={[{value:"",label:text.projects}, ...projects.map(value => ({value,label:value}))]} />
      <AnalysisSelect name={t("dashboard.sessions.sourceAll")} value={source} active={!!source} onChange={filter(setSource)}
        options={[{value:"",label:t("dashboard.sessions.sourceAll")}, ...sources.map(value => ({value,label:sourceLabel(value)}))]} />
      <AnalysisSelect name={t("dashboard.sessions.stateAll")} value={state} active={!!state} onChange={filter(setState)}
        options={[{value:"",label:t("dashboard.sessions.stateAll")}, ...([...states, "active", "idle"] as const).map(value => ({
          value, label:(value === "active" ? t("dashboard.sessions.metricRunning") :
            value === "idle" ? t("dashboard.sessions.stateIdle") : text[value]) + " · " + byClue.filter(v => v.status === value).length,
        }))]} />
      <AnalysisSelect name={text.clues} value={clue} active={!!clue} onChange={filter(setClue)}
        options={[{value:"",label:text.clues}, ...clueKinds.map(value => ({
          value, label:text[value] + " · " + byState.filter(v => v.clues.some(c => c.kind === value)).length,
        }))]} />
      <input className="db-search" type="search" aria-label={t("dashboard.sessions.search")}
        placeholder={t("dashboard.sessions.search")} value={query} onChange={e => filter(setQuery)(e.target.value)} />
    </div>
    <details className="db-archive">
      <summary>{zh?"完成时间、用量与排序":"Completion, usage & order"}{advanced?" · ✓":""}</summary>
      <div className="db-history-fields">
        {([["from","完成起始","Finished after"],["to","完成截止","Finished by"],["minTokens","最低 Tokens","Min tokens"],["maxTokens","最高 Tokens","Max tokens"],
          ["minCost","最低费用","Min cost"],["maxCost","最高费用","Max cost"]] as const).map(([key,cn,en])=>{
          const time=key==="from"||key==="to";
          return <label key={key}>{zh?cn:en}{key.endsWith("Cost")?" · "+currency.toUpperCase():""}
            <input className="db-search" type={time?"time":"number"} min={time?undefined:"0"} step={time?60:"any"}
              value={ranges[key]} name={key} onChange={e=>range(key,e.target.value)} /></label>;
        })}
        <AnalysisSelect name={zh?"任务排序":"Task order"} value={ranges.sort} active={!!ranges.sort} onChange={v=>range("sort",v)}
          options={["","latest","tokens","cost"].map((value,i)=>({value,label:(zh?["优先处理","最近请求","用量最高","已知费用最高"]:["Attention","Latest","Most tokens","Highest known cost"])[i]}))}/>
      </div>
      <small>{zh?"完成时间仅匹配有结束事件的本轮任务，按本地时刻筛选。费用范围排除缺价任务。":"Local completion time requires a turn-end event. Cost filters exclude partial estimates."}</small>
    </details>
    <div className="db-center__tools">
      <strong>{visible.length} {text.tasks}</strong>
      <details className="db-center__guide"><summary>{locale === "zh" ? "状态与效率说明" : "About signals"}</summary>
        <p>{text.signals}</p><p>{text.criteria}</p>
      </details>
      <button type="button" className="db-linkbtn" aria-pressed={compact} onClick={() => setCompact(!compact)}>
        {compact ? (locale === "zh" ? "详细视图" : "Show details") : (locale === "zh" ? "紧凑视图" : "Compact view")}
      </button>
      {filtered && <button type="button" className="db-linkbtn" onClick={() => {
        setSource(""); setProject(""); setState(""); setClue(""); setQuery(""); setRanges(defaults); setPage(0);
      }}>{locale === "zh" ? "清除筛选" : "Clear filters"}</button>}
    </div>
    {!visible.length && <p>{text.empty}</p>}
    {visible.slice(current*size, (current+1)*size).map(({ group, status, minutes, missing, clues }) => {
      const root = group.root;
      const show = expanded === group.key;
      return <article data-compact={compact && !show} className="db-center__row" key={group.key}>
        <div className="db-center__head">
          <span data-status={status}>{status === "active" ? t("dashboard.sessions.metricRunning") :
            status === "idle" ? t("dashboard.sessions.stateIdle") : text[status]}
            {minutes > 0 && " · " + minutes + " " + text.minutes}</span>
          <strong>{sourceLabel(root.source)}</strong>
          <span title={root.project ?? ""}>{projectName(root) || text.unknown}</span>
          {group.missing && <span>{text.missing}</span>}
          <b>{estimatedCost(group[currency], currency, missing)}</b>
        </div>
        <button type="button" className="db-linkbtn db-center__name" onClick={() => open(root)}
          title={root.session_id}>{targetName(root) || root.model_id || "—"}</button>
        <div className="db-center__stats">
          <span>{text.latest} {stamp(group.end)}</span><span>{group.requests} {text.requests}</span>
          <span title={group.tokens.toLocaleString()}>{sessionTokens(group.tokens)} tokens</span>
          {root.speed_tps != null && <span>{text.average} {root.speed_tps.toFixed(1)} tok/s</span>}
          {group.members.length>1 && <button type="button" className="db-linkbtn" aria-expanded={show}
            onClick={() => { setMemberPage(0); setExpanded(show ? "" : group.key); }}>{show ? "▾" : "▸"} {group.members.length-1} {text.children}</button>}
        </div>
        {clues.length > 0 && <div className="db-center__stats db-center__clues">
          {clues.map(c => <button type="button" key={c.kind} className="db-linkbtn"
            title={targetName(c.session)} onClick={() => open(c.session)}>
            {text[c.kind]} {c.kind === "cache" ? c.value.toFixed(1) + " pp" :
              c.kind === "growth" ? "+" + sessionTokens(Math.round(c.value)) + " tokens" :
              c.kind === "agents" ? estimatedCost(c.value, currency) + " · " + ((c.share ?? 0) * 100).toFixed(1) + "%" : c.value}
          </button>)}
        </div>}
        {show && <MemberList currency={currency} missing={missing} group={group} page={memberPage} setPage={setMemberPage} open={open} />}
      </article>;
    })}
    <SessionPager page={current} pages={pages} onChange={setPage} />
  </Card></>;
}
