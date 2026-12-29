import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { OfficeTask, SpeedDevice } from "./types";
import { remoteTasks, taskText } from "./network";
import { roomTitle } from "./roomDirectory";
import { formatTpsCompact } from "./format";

const states = {
  active:["近期活跃","Active"],idle:["空闲","Idle"],waiting:["等待确认","Waiting"],
  done:["本轮结束","Finished"],error:["出错","Error"],interrupted:["中断","Stopped"],
};
export function OfficeTaskLine({row: r, zh}: {row: OfficeTask; zh: boolean}) {
  return <div data-state={r.status}>
    <span>{r.source}</span><span title={r.project}>{r.project || "—"}</span>
    <span>{Math.floor(r.seconds/60)}:{String(r.seconds%60).padStart(2,"0")}</span>
    <span>{states[r.status]?.[zh?0:1] ?? "—"}</span>
  </div>;
}

export function OfficeBoard({rooms,zh}:{rooms:SpeedDevice[];zh:boolean}) {
  const [local,update]=useState<OfficeTask[]|null>();
  const [only,filter]=useState(false);
  useEffect(()=>{
    let id=0,revision=0;
    async function refresh(){
      const seq=++revision;
      clearTimeout(id);
      if(document.hidden){update(undefined);return;}
      const next=await invoke<OfficeTask[]>("get_office_tasks").catch(()=>null);
      if(seq!==revision)return;
      update(next);
      id=window.setTimeout(refresh,10000);
    }
    void refresh();
    document.addEventListener("visibilitychange",refresh);
    return ()=>{++revision;clearTimeout(id);document.removeEventListener("visibilitychange",refresh);};
  },[]);
  const devices=rooms.filter(r=>r.included&&!r.lastSeen);
  const counts=new Map(remoteTasks(devices).map(d=>[d.id,d.counts]));
  const cards=devices.map(d=>{
    const count=counts.get(d.id);
    const rows=d.local?local:count?d.taskRows:undefined;
    const shown=rows?.filter(r=>!only || r.status==="waiting" || r.status==="error");
    if(only && !shown?.length && !count?.waiting && !count?.errors) return null;
    const sources=[...new Set((d.models??[]).filter(m=>m.tps>0||m.streams>0).map(m=>m.source))];
    return <section key={d.id}>
      <strong>{roomTitle(d)} {d.local && (zh?"· 本机":"· Local")}</strong>
      <b>{d.estimated&&"≈"}{formatTpsCompact(d.tps)} tok/s</b>
      {sources.length>0 && <small>{zh?"输出 / 并发":"Output / streams"} · {sources.join(" · ")}</small>}
      {count && <small>{taskText(count,zh)}</small>}
      {shown?.map((r,i)=><OfficeTaskLine key={i} row={r} zh={zh}/>)}
      {!rows && <small>{d.local?(local===null?(zh?"读取失败":"Unavailable"):"…"):(zh?"未共享项目明细":"Project details not shared")}</small>}
      {rows?.length===0 && <small>{zh?"近 5 分钟无任务":"No recent tasks"}</small>}
    </section>;
  }).filter(Boolean);
  return <>
    <div className="room-board">
      <button type="button" aria-pressed={only} onClick={()=>filter(!only)}>{only?(zh?"显示全部":"All tasks"):(zh?"只看等待和出错":"Waiting and errors")}</button>
      {cards.length?cards:<p>{zh?"暂无匹配任务":"No matching tasks"}</p>}
    </div>
    <p>{zh?"近 5 分钟 · 最多 12 项 · 时长按近 1 小时会话跨度估算。明细需双方开启。":"Last 5 min · 12 tasks max · Approximate session span in the last hour. Details require mutual opt-in."}</p>
  </>;
}
