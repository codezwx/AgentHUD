import { useI18n } from "../../i18n";
import type { Plan } from "./SubscriptionBook";

export function syncChanges(plans:Plan[]) {
  return plans.flatMap(plan=>{
    const history=plan.history??[];
    return history.flatMap((before,i)=>{
      if(before.action!=="sync") return [];
      // History records the state before each write. The next snapshot
      // isolates this update from any subsequent user edits.
      const after=history[i+1]??plan;
      return [{key:plan.id+"-"+i,index:i,before,after}];
    });
  }).sort((a,b)=>b.before.date.localeCompare(a.before.date) || b.index-a.index);
}

export function SubscriptionChanges({plans,failed,retry,busy}:{
  plans:Plan[];failed:string[];retry:()=>void;busy:boolean;
}) {
  const zh=useI18n().locale==="zh";
  const log=syncChanges(plans);
  const review=plans.filter(p=>(!p.status || p.status==="active")&&(p.review_price || p.review_date));
  return <>
    {!!failed.length && <div role="alert" className="db-plans__sync">
      <span>{zh?"同步失败，已保留上次记录":"Refresh failed. Previous data retained"} · {failed.join(" / ")}</span>
      <button className="db-linkbtn" type="button" disabled={busy} onClick={retry}>{zh?"重试同步":"Retry sync"}</button>
    </div>}
    {!!review.length && <div role="status" className="db-plans__sync">
      <span>{zh?"套餐信息已变化，请核对":"Plan changed. Check details"} · {review.length}
        {review.map(p=><small key={p.id}>{p.label} · {[p.review_price && (zh?"实付金额":"Payment"),
          p.review_date && (zh?"续费日期":"Renewal")].filter(Boolean).join(" / ")}</small>)}
      </span>
    </div>}
    {!!log.length && <details className="db-plans__history">
      <summary>{zh?"自动同步变更":"Automatic changes"} · {log.length} · {log[0].before.date}</summary>
      {log.map(({key,before,after})=><p key={key}>
        <time>{before.date}</time> · {before.label}{before.label!==after.label && " → "+after.label}
        {after.review_price && (zh?" · 套餐变更，金额待确认":" · Tier changed, verify price")}
        {after.review_date ? (zh?" · 续费日待确认":" · Verify renewal") :
          (before.renewal!==after.renewal || before.review_date) &&
            " · "+(before.review_date?"—":before.renewal)+" → "+after.renewal}
      </p>)}
    </details>}
  </>;
}
