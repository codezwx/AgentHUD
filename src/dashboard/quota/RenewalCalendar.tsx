import { useState } from "react";
import { useI18n } from "../../i18n";
import { formatCost } from "../../format";
import { localDate } from "./planDetection";
import type { Plan } from "./SubscriptionBook";

export function calendarEntries(plans:Plan[]) {
  return plans.flatMap(p=>{
    const paid=(p.history??[]).filter(h=>h.action==="renew").map(h=>({
      day:h.date,label:h.label,kind:"paid",amount:h.review_price?null:h.cents,currency:h.currency,
    }));
    if(!p.review_date && (!p.status || p.status==="active")) paid.push({
      day:p.renewal,label:p.label,kind:p.expiry_only?"expiry":"next",
      amount:p.review_price || p.expiry_only ? null : p.cents,currency:p.currency,
    });
    return paid;
  }).sort((a,b)=>a.day.localeCompare(b.day));
}

export function RenewalCalendar({plans,now}:{plans:Plan[];now:number}) {
  const zh=useI18n().locale==="zh";
  const [offset,move]=useState(0);
  const [day,select]=useState("");
  const d=new Date(now), start=new Date(d.getFullYear(),d.getMonth()+offset,1);
  const month=localDate(start.getTime()).slice(0,7),today=localDate(now);
  const count=new Date(start.getFullYear(),start.getMonth()+1,0).getDate();
  const events=calendarEntries(plans);
  const shown=events.filter(e=>e.day.startsWith(month));
  const due=events.filter(e=>e.kind==="next" && e.day>=today);
  const next=(days:number)=>due.filter(e=>e.day<localDate(new Date(d.getFullYear(),d.getMonth(),d.getDate()+days).getTime()));
  const total=(entries:typeof events)=>{
    const amounts=new Map<Plan["currency"],number>();
    for(const e of entries) if(e.amount!=null) amounts.set(e.currency,(amounts.get(e.currency)??0)+e.amount);
    const labels=[...amounts].map(([unit,c])=>formatCost(c/100,unit));
    if(entries.some(e=>e.amount==null))labels.push(zh?"含待核对":"Some unpriced");
    return labels.join(" + ")||"—";
  };
  const change=(n:number)=>{move(n);select("");};
  return <details className="db-calendar db-analysis-fold">
    <summary>{zh?"续费日历":"Renewal calendar"} · {month}</summary>
    <div className="db-plans__sync">
      <button type="button" className="db-linkbtn" onClick={()=>change(offset-1)}>{zh?"上月":"Previous"}</button>
      <button type="button" className="db-linkbtn" onClick={()=>change(0)}>{zh?"本月":"Today"}</button>
      <button type="button" className="db-linkbtn" onClick={()=>change(offset+1)}>{zh?"下月":"Next"}</button>
      <span>{zh?"选中月已记录续费":"Recorded renewals"} {total(shown.filter(e=>e.kind==="paid"))} · {zh?"待付":"Upcoming"} {total(shown.filter(e=>e.day>=today && e.kind==="next"))}</span>
    </div>
    <div className="db-calendar-grid">
      {(zh?"一 二 三 四 五 六 日":"Mo Tu We Th Fr Sa Su").split(" ").map(n=><span key={n}>{n}</span>)}
      {Array.from({length:count},(_,i)=>{
        const key=month+"-"+String(i+1).padStart(2,"0");
        const onDay=shown.filter(e=>e.day===key);
        return <button type="button" key={key} disabled={!onDay.length} aria-label={key}
          style={i===0?{gridColumnStart:(start.getDay()+6)%7+1}:undefined}
          aria-current={today===key?"date":undefined} aria-pressed={day===key}
          onClick={()=>select(day===key?"":key)}>{i+1}{!!onDay.length&&<b> · {onDay.length}</b>}</button>;
      })}
    </div>
    {shown.filter(e=>!day||day===e.day).map((e,i)=><p key={i}>{e.day} · {e.label} · {e.kind==="expiry"?(zh?"到期不续":"Expires"):
      (e.kind==="paid"?(zh?"已续费":"Paid"):e.day<today?(zh?"待核对":"Past due"):(zh?"续费":"Renewal"))+" "+total([e])}</p>)}
    <small>{zh?"含今天，每项仅计下次扣款。已付仅统计手动确认的续费。":"Includes today and only the next charge. Paid totals use confirmed renewals."}
      {zh?" 未来 7 天 ":" Next 7 days "}{total(next(7))} · {zh?"未来 30 天 ":"Next 30 days "}{total(next(30))}</small>
  </details>;
}
