import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../../i18n";
import type { Currency, TaskModel, TaskRequest } from "../../types";
import { formatTaskCost, stamp, targetName, taskRequestCost, type TaskGroup } from "./taskTimeline";
import { TaskRequestLogButton } from "./TaskRequestLogButton";
import { SessionPager, PICK_SIZE } from "./SessionPager";
import { sourceLabel } from "../logs/model";

type Evidence = {
  source: "codex" | "claude"; session_id: string;
  before: TaskModel[]; current: TaskModel[]; top: TaskRequest[]; retried: TaskRequest[];
};
type Context = {
  start: number; currency: Currency; days: number; pace: number; spend: number;
  before: TaskGroup[]; current: TaskGroup[];
};
type Metric = "model" | "task" | "member";
type Bucket = { key: string; label: string; before: number; current: number; retries: number; requests: number };
type Sample = Record<Metric, string> & {
  source: Evidence["source"]; id: string; agent: boolean; name: string; key: string; row: TaskRequest;
};

export function attributeSpend(context: Context, evidence: Evidence[]) {
  const { days, currency, pace, spend } = context;
  const index = new Map(evidence.map(e => [e.source + "/" + e.session_id, e]));
  const samples = new Map<string, Sample>();
  const dimensions = { model: new Map<string, Bucket>(), task: new Map<string, Bucket>(), member: new Map<string, Bucket>() };
  let baseline = 0, total = 0;
  for (const side of ["before", "current"] as const) {
    for (const group of context[side]) {
      for (const { session, depth } of group.members) {
        const member = session.source + "/" + session.session_id;
        const data = index.get(member);
        if (!data) continue;
        const task = group.key;
        const name = targetName(session);
        for (const model of data[side]) {
          if (model.unpriced_requests) return null;
          const amount = currency === "usd" ? model.cost_usd : model.cost_cny;
          if (side === "before") baseline += amount / days;
          else total += amount;
          const add = (metric: Metric, key: string, label: string) => {
            const map = dimensions[metric];
            const bucket = map.get(key) ?? { key, label, before: 0, current: 0, retries: 0, requests: 0 };
            if (side === "before") bucket.before += amount / days;
            else {
              bucket.current += amount;
              bucket.retries += model.retries;
              bucket.requests += model.requests;
            }
            map.set(key, bucket);
          };
          add("model", model.model_id, model.model_id);
          add("task", task, sourceLabel(session.source) + " · " + targetName(group.root));
          if (depth > 0) add("member", member, name);
        }
        if (side !== "current") continue;
        for (const row of [...data.retried, ...data.top]) {
          const key = JSON.stringify([member, row.row_key, row.ts]);
          samples.set(key, { key, agent: depth > 0, name, task, member, model: row.model_id, row, source: data.source, id: data.session_id });
        }
      }
    }
  }
  const matches = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, a, b);
  if (!matches(total, spend) || !matches(baseline, pace)) return null;
  const sorted = (metric: Metric) => [...dimensions[metric].values()]
    .map(row => ({ ...row, delta: row.current - row.before }))
    .sort((a, b) => b.delta - a.delta || b.current - a.current);
  return {
    model: sorted("model"), task: sorted("task"), member: sorted("member"),
    samples: [...samples.values()].sort((a, b) =>
      (b.row.cost_usd ?? 0) - (a.row.cost_usd ?? 0) || b.row.ts - a.row.ts),
  };
}

export function SpendAttribution({ context }: { context: Context }) {
  const { t, locale } = useI18n();
  const { start, days, currency, pace, spend } = context;
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    section.current?.scrollIntoView({ block: "nearest" });
  }, [start]);
  const [data, setData] = useState<Evidence[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [metric, setMetric] = useState<Metric>("model");
  const [filter, setFilter] = useState<string>();
  const [retryOnly, setRetryOnly] = useState(false);
  const [page, setPage] = useState(0);
  useEffect(() => {
    let active = true;
    const date = new Date(start);
    const timer = setTimeout(() => {
      invoke<Evidence[]>("get_budget_spend_evidence", {
        start, year: date.getFullYear(), month: date.getMonth() + 1,
      }).then(rows => { if (active) setData(rows); }).catch(() => { if (active) setFailed(true); });
    }, 80);
    return () => { active = false; clearTimeout(timer); };
  }, [start, attempt]);
  const report = useMemo(() => data && attributeSpend(context, data), [data, context]);
  const money = (n: number) => formatTaskCost(n, currency);
  const signed = (n: number) => Math.abs(n) < 1e-12 ? money(0) : (n < 0 ? "−" : "+") + money(Math.abs(n));
  const samples = report?.samples.filter(s =>
    (metric !== "member" || s.agent) && (filter === undefined || s[metric] === filter) && (!retryOnly || (s.row.retry_count ?? 0) > 0)) ?? [];
  const headers = { model: t("dashboard.sessions.colModel"), task: t("dashboard.sessions.rank.task"),
    member: t("dashboard.sessions.tasks.agent") };
  return <section className="db-attribution" ref={section}>
    <strong>{new Date(start).toLocaleDateString(locale)} · {t("dashboard.sessions.spend.summary", {
      days, pace: money(pace), amount: money(spend), change: signed(spend - pace),
    })}</strong>
    {failed ? <button type="button" className="db-linkbtn" onClick={() => {
      setFailed(false); setAttempt(n => n + 1);
    }}>{t("dashboard.sessions.spend.retry")}</button> :
      !report ? <p role="status">{report === null ? t("dashboard.sessions.spend.changed") : t("common.loading")}</p>
      : <>
        <p>{t("dashboard.sessions.spend.scope")}</p>
        <div className="db-ranking__filters">
          {(["model", "task", "member"] as const).map(key =>
            <button type="button" className="db-btn db-btn--sm" key={key} aria-pressed={metric === key}
              onClick={() => { setMetric(key); setFilter(undefined); setPage(0); }}>{headers[key]}</button>)}
        </div>
        {!report[metric].length ? <p>{t("dashboard.sessions.spend.noAgents")}</p> :
          <div className="db-ranking__scroll"><table>
            <thead><tr><th>{headers[metric]}</th><th>{t("dashboard.sessions.spend.average")}</th>
              <th>{t("dashboard.sessions.backtest.spend")}</th><th>{t("dashboard.sessions.trend.delta")}</th>
              <th>{t("dashboard.sessions.colRequests")}</th><th>{t("dashboard.sessions.cost.retryAttempts")}</th></tr></thead>
            <tbody>{report[metric].map(item => <tr key={item.key}>
              <td><button type="button" className="db-linkbtn" aria-pressed={filter === item.key}
                onClick={() => { setFilter(filter === item.key ? undefined : item.key); setPage(0); }}>
                {item.label || t("dashboard.sessions.cost.unknown")}</button></td>
              <td>{money(item.before)}</td><td>{money(item.current)}</td><td>{signed(item.delta)}</td>
              <td>{item.requests}</td><td>{item.retries}</td>
            </tr>)}</tbody>
          </table></div>}
        <div className="db-compare__links">
          <strong>{t("dashboard.sessions.spend.records")} · {samples.length}</strong>
          <label><input type="checkbox" checked={retryOnly} onChange={e => {
            setRetryOnly(e.target.checked); setPage(0);
          }} /> {t("dashboard.sessions.insights.retried")}</label>
          {filter !== undefined && <button type="button" className="db-linkbtn" onClick={() => {
            setFilter(undefined); setPage(0);
          }}>{t("dashboard.sessions.rank.reset")}</button>}
        </div>
        <p>{t("dashboard.sessions.spend.note")}</p>
        <SessionPager page={page} pages={Math.ceil(samples.length / PICK_SIZE)} onChange={setPage} />
        {samples.slice(page * PICK_SIZE, (page + 1) * PICK_SIZE).map(({ row, name, source, id, key }) =>
          <div className="db-compare__links db-spend-row" key={key}>
            <span>{name} · {stamp(row.ts)} · {row.model_id || t("dashboard.sessions.cost.unknown")}</span>
            <strong>{taskRequestCost(row, currency)}</strong>
            {!!row.retry_count && <span>{t("dashboard.logs.detailRetry")} {row.retry_count}</span>}
            <TaskRequestLogButton source={source} sessionId={id} request={row} currency={currency} />
          </div>)}
      </>}
  </section>;
}
