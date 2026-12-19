import { useMemo, useState } from "react";
import { useI18n } from "../../i18n";
import type { Currency, LiveSession, TaskRequest, TaskRetryStats } from "../../types";
import { sourceLabel } from "../logs/model";
import {
  formatTaskCost, stamp, targetName, taskCosts, taskRequestCost, taskRetryStats, taskTopRequests,
  type TaskGroup,
} from "./taskTimeline";

type Amount = Pick<TaskRetryStats, "cost_usd" | "cost_cny" | "requests" | "unpriced_requests">;
const absent = { cost_usd: 0, cost_cny: 0, requests: 0, unpriced_requests: 0 };

export function compareSide(group: TaskGroup) {
  let input = 0, cached = 0;
  for (const { session } of group.members) {
    input += session.input_tokens;
    cached += session.cache_read_tokens;
  }
  const retry = taskRetryStats(group.members);
  const costs = taskCosts(group);
  return {
    group, costs,
    models: new Map(costs?.models.map(model => [model.model_id, model])),
    cache: input > 0 && cached >= 0 && cached <= input ? 100 * cached / input : null,
    retry: retry.supported ? retry.total : null,
    top: taskTopRequests(group.members),
  };
}

type Side = ReturnType<typeof compareSide>;
type PickRequest = (group: TaskGroup, session: LiveSession, request: TaskRequest) => void;

export function comparisonAmounts(a: Amount | null, b: Amount | null, currency: Currency) {
  const value = (v: Amount) => currency === "usd" ? v.cost_usd : v.cost_cny;
  const label = (v: Amount) => v.unpriced_requests && v.unpriced_requests >= v.requests
    ? "—" : formatTaskCost(value(v), currency) + (v.unpriced_requests ? "*" : "");
  if (!a || !b) return { a: a ? label(a) : "—", b: b ? label(b) : "—", delta: null };
  const diff = value(b) - value(a);
  // Summing the same costs in a different order may introduce floating-point noise.
  const delta = a.unpriced_requests || b.unpriced_requests ? null :
    Math.abs(diff) <= Number.EPSILON * 8 * Math.max(value(a), value(b)) ? 0 : diff;
  return { a: label(a), b: label(b), delta };
}

function ComparisonTable({ a, b, currency, onPick }: {
  a: Side; b: Side; currency: Currency; onPick: PickRequest;
}) {
  const { t, locale } = useI18n();
  const left = a.costs, right = b.costs;
  if (!left || !right) return <p role="status">{t("dashboard.sessions.compare.unavailable")}</p>;
  const cells = (first: string, second: string, change: string) =>
    <><td>{first}</td><td>{second}</td><td>{change}</td></>;
  const signed = (delta: number) =>
    (delta > 0 ? "+" : delta < 0 ? "−" : "") + formatTaskCost(Math.abs(delta), currency);
  const money = ({ a, b, delta }: ReturnType<typeof comparisonAmounts>) =>
    cells(a, b, delta == null ? "—" : signed(delta));
  const costs = (x: Amount | null, y: Amount | null) => money(comparisonAmounts(x, y, currency));
  const count = (n: number) => n.toLocaleString(locale, { maximumFractionDigits: 0 });
  const counts = (x?: number, y?: number) => cells(x == null ? "—" : count(x), y == null ? "—" : count(y),
    x == null || y == null ? "—" : (y > x ? "+" : "") + count(y - x));
  const percent = (n: number | null) => n == null ? "—" : n.toFixed(1) + "%";
  const gap = a.cache == null || b.cache == null ? null : Number((b.cache - a.cache).toFixed(1));
  const models = Array.from(new Set([...a.models.keys(), ...b.models.keys()]), id => ({
    id, ...comparisonAmounts(a.models.get(id) ?? absent, b.models.get(id) ?? absent, currency),
  })).sort((x, y) => Math.abs(y.delta ?? 0) - Math.abs(x.delta ?? 0));
  const missing = left.total.unpriced_requests + right.total.unpriced_requests;
  const total = comparisonAmounts(left.total, right.total, currency);
  const direction = Math.sign(total.delta ?? 0);
  const driver = direction ? models.find(model =>
    model.delta != null && Math.sign(model.delta) === direction) : null;
  return <>
    {total.delta != null && driver?.delta != null && <p>
      <strong>{t("dashboard.sessions.compare.driver", {
        total: signed(total.delta), model: driver.id || t("dashboard.sessions.cost.unknown"), change: signed(driver.delta),
      })}</strong>
    </p>}
    <div className="db-compare__scroll">
      <table className="num">
        <thead><tr><th>{t("dashboard.sessions.compare.metric")}</th><th>A</th><th>B</th><th>B − A</th></tr></thead>
        <tbody>
          <tr><th>{t("dashboard.sessions.compare.total")}</th>{money(total)}</tr>
          <tr><th>{t("dashboard.sessions.colRequests")}</th>{counts(a.group.requests, b.group.requests)}</tr>
          <tr><th>Tokens</th>{counts(a.group.tokens, b.group.tokens)}</tr>
          <tr><th>{t("dashboard.sessions.compare.cache")}</th>{cells(percent(a.cache), percent(b.cache),
            gap == null ? "—" : t("dashboard.sessions.insights.delta", { n: (gap > 0 ? "+" : "") + gap.toFixed(1) }))}</tr>
          <tr><th>{t("dashboard.sessions.insights.root")}</th>{costs(left.main, right.main)}</tr>
          <tr><th>{t("dashboard.sessions.cost.agents")}</th>{costs(left.agents, right.agents)}</tr>
          <tr><th>{t("dashboard.sessions.cost.retryAttempts")}</th>{counts(a.retry?.retries, b.retry?.retries)}</tr>
          <tr><th>{t("dashboard.sessions.compare.retry")}</th>{costs(a.retry, b.retry)}</tr>
          <tr><th colSpan={4}>{t("dashboard.sessions.compare.models")}</th></tr>
          {models.map(model => <tr key={model.id}>
            <th>{model.id || t("dashboard.sessions.cost.unknown")}</th>{money(model)}
          </tr>)}
        </tbody>
      </table>
    </div>
    {missing > 0 && <p>{t("dashboard.sessions.cost.partial", { n: missing })}</p>}
    <p>{t("dashboard.sessions.compare.note")}</p>
    {[a, b].map((side, i) => <div key={side.group.key} className="db-compare__links">
      <strong>{i ? "B" : "A"} · {t("dashboard.sessions.cost.topTitle")}</strong>
      {!side.top.items.length && " —"}
      {side.top.items.map(({ key, session, request }) =>
        <button key={key} type="button" className="db-linkbtn" onClick={() => onPick(side.group, session, request)}>
          {request.model_id || t("dashboard.sessions.cost.unknown")} · {stamp(request.ts)} · {taskRequestCost(request, currency)}
        </button>)}
      {side.top.partialCandidates && <p>{t("dashboard.sessions.cost.topPartial")}</p>}
    </div>)}
  </>;
}

export function TaskComparison({ groups, current, currency, onPick }: {
  groups: TaskGroup[]; current: TaskGroup; currency: Currency; onPick: PickRequest;
}) {
  const { t } = useI18n();
  const [[base, other], setPair] = useState<string[]>([]);
  const first = base ? groups.find(g => g.key === base) : undefined;
  const second = other ? groups.find(g => g.key === other) : undefined;
  const a = useMemo(() => first && compareSide(first), [first]);
  const b = useMemo(() => second && compareSide(second), [second]);
  if (!base && groups.length < 2) return null;
  const name = (g: TaskGroup) => sourceLabel(g.root.source) + " · " + targetName(g.root) + " · " + stamp(g.end);
  return <section className="db-compare">
    <div className="db-compare__links">
      {!base ? <button type="button" className="db-btn db-btn--sm" onClick={() => setPair([current.key])}>
        {t("dashboard.sessions.compare.start")}
      </button> : <>
        <strong>{t("dashboard.sessions.compare.title")}</strong>
        {a && current.key !== base && current.key !== other &&
          <button type="button" className="db-btn db-btn--sm" onClick={() => setPair([base, current.key])}>
            {t("dashboard.sessions.compare.choose")}
          </button>}
        {a && b && <button type="button" className="db-linkbtn" onClick={() => setPair([other, base])}>
          {t("dashboard.sessions.compare.swap")}
        </button>}
        <button type="button" className="db-linkbtn" onClick={() => setPair([])}>{t("dashboard.sessions.compare.clear")}</button>
      </>}
    </div>
    {base && <>
      {first && <p>A · {name(first)}</p>}
      {second && <p>B · {name(second)}</p>}
      {(!a || (other && !b)) ? <p role="status">{t("dashboard.sessions.compare.expired")}</p>
        : b ? <ComparisonTable a={a} b={b} currency={currency} onPick={onPick} />
        : <p role="status">{t("dashboard.sessions.compare.hint")}</p>}
    </>}
  </section>;
}
