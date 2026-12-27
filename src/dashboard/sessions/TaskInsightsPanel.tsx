import { AnalysisSelect } from "../AnalysisSelect";
import { sessionTokens } from "./sessionTokens";
import { useMemo, useState } from "react";
import { SessionPager } from "./SessionPager";
import { useI18n } from "../../i18n";
import type { Currency, LiveSession, TaskRequest } from "../../types";
import {
  filterTaskIssues, taskIssues, formatTaskCost, stamp, targetName, taskHighlights, taskRequestCost,
  type TaskGroup, type TaskTopRequests,
} from "./taskTimeline";

export function TaskInsightsPanel({ members, selected, top, totalUsd, currency, onPick, onInspect }: {
  members: TaskGroup["members"];
  selected: LiveSession;
  top: TaskTopRequests;
  totalUsd: number;
  currency: Currency;
  onPick: (session: LiveSession, row: TaskRequest) => void;
  onInspect: (session: LiveSession, tools: boolean) => void;
}) {
  const { t } = useI18n();
  const issues = useMemo(() => taskIssues(members), [members]);
  const summary = taskHighlights(members, top, totalUsd);
  if (!summary || !selected.insights) return null;
  const { agent, share, failures, unknown, last } = summary;
  const { phases, switches, last_switch } = selected.insights;
  const sessionDetails = phases || last_switch || selected.source === "claude";
  if (!failures && share == null && !agent && !sessionDetails && !issues.rows.length) return null;
  const money = (usd: number, cny: number) => formatTaskCost(currency === "usd" ? usd : cny, currency);
  const count = (n: number) => sessionTokens(Math.round(n));
  const before = phases?.[0].cache_ratio;
  const after = phases?.[1].cache_ratio;
  const delta = before != null && after != null ? (after - before) * 100 : null;
  return (
    <section className="db-task-insights">
      <h5>{t("dashboard.sessions.insights.title")}</h5>
      {share != null && <div className="db-task-insights__share">
        <span>{t("dashboard.sessions.insights.share", { n: top.items.length, pct: (share * 100).toFixed(1) })}</span>
        <span aria-hidden="true"><i style={{ width: share * 100 + "%" }} /></span>
      </div>}
      {agent && <div>
        {t("dashboard.sessions.insights.agent")} ·{" "}
        <button type="button" aria-pressed={selected === agent} onClick={() => onInspect(agent, false)}>
          {targetName(agent)} · {money(agent.cost_usd, agent.cost_cny)}
        </button>
      </div>}
      {failures > 0 && <>
        <div>
          {t("dashboard.sessions.insights.fail", { n: failures,
            amount: unknown === failures ? "—" : money(summary.usd, summary.cny) })}
          {unknown > 0 && " · " + t("dashboard.sessions.insights.unknown", { n: unknown })}
          {last && <> · <button type="button" onClick={() => onPick(last.session, last.row)}>
            {t("dashboard.sessions.insights.last")} · {stamp(last.row.ts)}
          </button></>}
        </div>
        <p>{t("dashboard.sessions.insights.note")}</p>
      </>}
      {!!issues.rows.length && <IssueList issues={issues} currency={currency} onPick={onPick} />}
      {sessionDetails && <h6>{t("dashboard.sessions.insights.scope")} · {targetName(selected)}</h6>}
      {phases && <>
        <div className="db-task-insights__phases num">
          <span>{t("dashboard.sessions.insights.input")}</span>
          <strong>{count(phases[0].mean_prompt)} → {count(phases[1].mean_prompt)} tokens</strong>
          {before != null && after != null && delta != null && <>
            <span>{t("dashboard.sessions.insights.cache")}</span>
            <strong>{(before * 100).toFixed(1)}% → {(after * 100).toFixed(1)}%{" "}
              ({t("dashboard.sessions.insights.delta", { n: (delta > 0 ? "+" : "") + delta.toFixed(1) })})</strong>
          </>}
        </div>
        <p>{t("dashboard.sessions.insights.phases", { n: phases[0].samples })}</p>
        <p className="num">{phases.map(p => stamp(p.start) + " – " + stamp(p.end)).join(" · ")}</p>
      </>}
      {last_switch && <>
        <div>{t("dashboard.sessions.insights.switch", { n: switches })}</div>
        <div className="db-task-insights__models">
          {last_switch.map((row, i) => <span key={row.row_key}>
            {i === 1 && " → "}
            <button type="button" onClick={() => onPick(selected, row)}>
              {row.model_id} · {taskRequestCost(row, currency)} · {stamp(row.ts)}
            </button>
          </span>)}
        </div>
      </>}
      {selected.source === "claude" && <button type="button" onClick={() => onInspect(selected, true)}>
        {t("dashboard.sessions.insights.read")}
      </button>}
    </section>
  );
}

const ISSUE_PAGE = 10;

function IssueList({ issues, currency, onPick }: {
  issues: ReturnType<typeof taskIssues>;
  currency: Currency;
  onPick: (session: LiveSession, row: TaskRequest) => void;
}) {
  const { t } = useI18n();
  const [kind, setKind] = useState("all");
  const [scope, setScope] = useState("all");
  const [page, setPage] = useState(0);
  const { items, known, missing } = useMemo(
    () => filterTaskIssues(issues.rows, kind, scope, currency), [issues, kind, scope, currency]);
  const pages = Math.ceil(items.length / ISSUE_PAGE);
  const current = Math.min(page, Math.max(0, pages - 1));
  const n = issues.rows.length;
  return (
    <details className="db-task-insights__related">
      <summary>{t("dashboard.sessions.insights.related", { n: issues.total ?? n })}</summary>
      {issues.total == null ? <p>{t("dashboard.sessions.insights.recentOnly")}</p>
        : issues.total > n && <p>{t("dashboard.sessions.insights.limited", { n })}</p>}
      <div className="db-task-issues__filters">
        <AnalysisSelect name={t("dashboard.sessions.insights.kind")} value={kind} active={kind !== "all"}
          onChange={v => { setKind(v); setPage(0); }} options={[
            {value:"all",label:t("dashboard.sessions.insights.allKinds")},
            {value:"failure",label:t("dashboard.logs.statusFailed")},
            {value:"retry",label:t("dashboard.sessions.insights.retried")},
          ]} />
        <AnalysisSelect name={t("dashboard.sessions.insights.origin")} value={scope} active={scope !== "all"}
          onChange={v => { setScope(v); setPage(0); }} options={[
            {value:"all",label:t("dashboard.sessions.insights.allSessions")},
            {value:"root",label:t("dashboard.sessions.insights.root")},
            {value:"agents",label:t("dashboard.sessions.tasks.agent")},
          ]} />
      </div>
      {items.length ? <>
        <p>{t("dashboard.sessions.insights.subtotal", { n: items.length,
          amount: missing === items.length ? "—" : formatTaskCost(known, currency) })}
          {missing > 0 && " · " + t("dashboard.sessions.insights.unknown", { n: missing })}</p>
        <p>{t("dashboard.sessions.insights.once")}</p>
        <SessionPager page={current} pages={pages} onChange={setPage} />
        <div className="db-task-issues__rows" key={JSON.stringify([current, kind, scope])}>
          {items.slice(current * ISSUE_PAGE, (current + 1) * ISSUE_PAGE).map(({ session, row, depth }) => (
            <button type="button" key={JSON.stringify([session.session_id, row.row_key, row.ts])}
              onClick={() => onPick(session, row)}>
              <span>{depth ? t("dashboard.sessions.tasks.agent") : t("dashboard.sessions.insights.root")} · {targetName(session)}</span>
              <span>{stamp(row.ts)} · {row.model_id || t("dashboard.sessions.cost.unknown")}</span>
              <span>
                {row.status === "error" && t("dashboard.logs.statusFailed") + " · "}
                {!!row.retry_count && t("dashboard.logs.detailRetry") + " " + row.retry_count + " · "}
                {taskRequestCost(row, currency)}
              </span>
            </button>
          ))}
        </div>
      </> : <p role="status">{t("dashboard.sessions.insights.empty")}</p>}
    </details>
  );
}
