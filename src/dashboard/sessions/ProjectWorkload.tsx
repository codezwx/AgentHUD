import { useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { saveReport } from "../../api";
import type { Currency, LiveSession } from "../../types";
import { useI18n } from "../../i18n";
import { projectCosts } from "./ProjectCosts";
import { useBudgets } from "./BudgetProvider";
import { budgetPath } from "./budgetPath";
import { estimatedCost, groupTasks } from "./taskTimeline";
import { sessionTokens } from "./sessionTokens";
import { dailyDate } from "./dailySummary";
import "./projectWorkload.css";

type Day = {start:number; requests:number; missing:number; usd:number; cny:number};
type Period = { sessions:LiveSession[]; from:number; to:number; days:Day[]; daily:Day[][] };
type Work = { period:Period; minutes:number[][] };
type Pair = [Work, Work];

export function workloads([before,{period,minutes}]:Pair,currency:Currency) {
  const previous = new Map(projectCosts(groupTasks(before.period.sessions),currency).map(p=>[p.path,p]));
  const index = new Map(period.sessions.map((s,i)=>[s,i]));
  return projectCosts(groupTasks(period.sessions),currency).map(p=>{
    const ticks = new Set<number>();
    const daily = new Map(period.days.map(day=>[day.start,{...day,amount:0}]));
    for (const {group} of p.tasks) for (const {session} of group.members) {
      const i = index.get(session)!;
      for (const m of minutes[i]) ticks.add(m);
      for (const bin of period.daily[i]) {
        const day = daily.get(bin.start);
        if (day) {day.requests+=bin.requests;day.amount+=bin[currency];day.missing+=bin.missing;}
      }
    }
    const old=previous.get(p.path);
    const change=old?.amount && !old.missing && !p.missing ? (p.amount/old.amount-1)*100 : null;
    const models=[...p.models].sort((a,b)=>b[1].tokens-a[1].tokens);
    return {...p,change,models,minutes:ticks.size,days:[...daily.values()]};
  });
}

export function ProjectWorkload({currency}:{currency:Currency}) {
  const zh = useI18n().locale==="zh";
  const budgets=useBudgets();
  const [data,setData]=useState<Pair>();
  const [span,setSpan]=useState(1);
  const [path,pick]=useState<string>();
  const [busy,setBusy]=useState(false);
  const [status,show]=useState("");
  async function load(days:number) {
    if(busy) return;
    setBusy(true); show("");
    try {
      const result=await invoke<Pair>("get_project_workload",{span:days});
      setData(result);setSpan(days);
    } catch {show(zh?"读取失败，点击周期重试":"Could not load. Select period to retry.");}
    finally {setBusy(false);}
  }
  const rows=useMemo(()=>data?workloads(data,currency):[],[data,currency]);
  const p=rows.find(r=>r.path===path)??rows[0];
  const money=(v:{amount:number;missing:number})=>estimatedCost(v.amount,currency,v.missing);
  const name=(v:string)=>v||(zh?"未标注项目":"Unknown");
  const minutes=(m:number)=>Math.floor(m/60)+"h "+m%60+"m";
  const period=data?.[1].period;
  const range=period?dailyDate(period.from)+" – "+dailyDate(period.to-1):"";
  const max=p?Math.max(0.001,...p.days.map(d=>d.amount)):1;
  const hint=zh?"本机 Codex / Claude · 活跃按有请求的分钟去重。与上一个完整周期比较，含今日时统计至查询时刻。* 仅含已计价部分。":"Local Codex / Claude · Distinct minutes with requests. Compared with prior full period, today is ongoing. * Partial estimate.";
  const reportName=span===7?(zh?"项目周报":"Weekly report"):span===30?(zh?"项目报告":"Project report"):(zh?"项目日报":"Daily report");
  const models=p?.models.map(([id,m])=>id+" · "+sessionTokens(m.tokens)+" tokens · "+money(m))??[];
  async function save(){
    if (!p || busy) return;
    const clean=(s:string)=>s.replace(/[\r\n<>\[\]!`]/g," ");
    const lines=["# "+reportName+" · "+clean(name(p.path)),range,hint,
      [p.tasks.length+(zh?" 项任务":" tasks"),p.requests+(zh?" 次请求":" requests"),p.tokens+" tokens",minutes(p.minutes),money(p)].join(" · "),
      "## "+(zh?"每日参考费用":"Daily estimates"),...p.days.map(d=>"- "+dailyDate(d.start)+" · "+money(d)),
      "## "+(zh?"模型用量":"Models"),...models.map(m=>"- "+clean(m))];
    setBusy(true);
    try {await saveReport(lines.join("\n\n"),"AgentHUD-project-"+span+"-"+Date.now()+".md");show(zh?"已导出":"Saved");}
    catch {show(zh?"导出失败":"Export failed");}
    finally{setBusy(false);}
  }
  return <details className="db-archive db-work" onToggle={e=>{if(e.currentTarget.open&&!data&&!busy)void load(1);}}>
    <summary>{zh?"项目工作量与成本分析":"Project workload & cost"}</summary>
    <div className="db-history-fields">
      {[1,0,7,30].map((v,i)=><button type="button" className="db-btn" key={v} disabled={busy} aria-pressed={span===v} onClick={()=>void load(v)}>
        {(zh?["今日","昨日","近 7 天","近 30 天"]:["Today","Yesterday","7 days","30 days"])[i]}</button>)}
      <span>{busy?"…":range}</span>
    </div>
    <small>{hint}</small>
    <p role="status">{status}</p>
    {data && !rows.length && <p>{zh?"本期无项目记录":"No project activity"}</p>}
    {p && <>
      <div className="db-work-scroll"><table><thead><tr>
        {(zh?["项目","任务","Tokens","活跃","参考费用","环比"]:["Project","Tasks","Tokens","Active","Estimate","Change"]).map(v=><th key={v}>{v}</th>)}
      </tr></thead><tbody>{rows.map(r=><tr key={r.path} data-selected={p===r}>
        <td><button type="button" className="db-linkbtn" onClick={()=>{pick(r.path);show("");}}>{name(r.path)}</button></td>
        <td>{r.tasks.length}</td><td title={r.tokens.toLocaleString()}>{sessionTokens(r.tokens)}</td>
        <td>{minutes(r.minutes)}</td><td>{money(r)}</td>
        <td>{r.change===null?"—":(r.change>=50?"⚠ ":"")+(r.change>0?"+":"")+r.change.toFixed(1)+"%"}</td>
      </tr>)}</tbody></table></div>
      <div className="db-history-fields"><strong>{name(p.path)}</strong>
        <button className="db-btn" disabled={busy} onClick={()=>void save()}>{(zh?"导出":"Export ")+reportName}</button>
      </div>
      {p.change!==null && p.change>=50 && <p role="status">{zh?"费用异常增长 ≥ 50%，建议核对模型和任务。":"Cost grew ≥ 50%. Review models and tasks."}</p>}
      {budgets?.usage.filter(u=>budgetPath(u.rule.path)===budgetPath(p.path)).map(u=><p key={u.rule.cycle}>
        {u.rule.cycle==="day"?(zh?"今日预算":"Today"):(zh?"本月预算":"This month")} · {zh?"剩余 ":"Remaining "}
        {u.missing?"—":estimatedCost(u.rule.limit-u.amount,u.rule.currency)} / {estimatedCost(u.rule.limit,u.rule.currency)}
      </p>)}
      <div className="db-work-chart">{p.days.map(day=>{
        const label=dailyDate(day.start)+" · "+money(day)+" · "+day.requests+(zh?" 次请求":" requests");
        return <span key={day.start} title={label} aria-label={label} role="img" style={{height:Math.max(2,day.amount/max*100)+"%"}}/>;
      })}</div>
      <small>{zh?"每日参考费用 · 悬停查看日期、费用和请求数":"Daily estimates · Hover for date, cost and requests"}</small>
      <ol>{models.map(m=><li key={m}>{m}</li>)}</ol>
      {!!p.incomplete && <small>{zh?"部分会话缺少模型明细":"Some model records are missing"}</small>}
    </>}
  </details>;
}
