import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AnalysisSelect } from "../AnalysisSelect";
import { useI18n } from "../../i18n";

const defaults={enabled:false,english:false,codex:true,claude:true,quiet:true,muted:[] as string[],
  events:["waiting","error","interrupted","done"],minutes:15};
type Settings=typeof defaults;
const toggle=(xs:string[],value:string)=>xs.includes(value)?xs.filter(x=>x!==value):[...xs,value];

export function TaskAlerts({projects}:{projects:string[]}) {
  const zh=useI18n().locale==="zh";
  const tr=(cn:string,en:string)=>zh?cn:en;
  const [cfg,set]=useState<Settings>();
  const [busy,lock]=useState(false);
  const [error,fail]=useState(false);
  useEffect(()=>{let live=true;
    invoke<Settings|null>("task_alert_preferences",{update:null}).then(p=>{if(live)set(p??defaults);},()=>{if(live)fail(true);});
    return ()=>{live=false;};
  },[]);
  const update=async(change:Partial<Settings>)=>{
    if(!cfg || busy)return;
    lock(true);
    try {
      const saved=await invoke<Settings>("task_alert_preferences",{update:{...cfg,...change,english:!zh}});
      if(!saved)throw Error();
      set(saved);fail(false);
    } catch {fail(true);} finally{lock(false);}
  };
  const flags=[["waiting",tr("等待回答","Waiting")],["done",tr("本轮结束","Completed")],
    ["error",tr("请求出错","Error")],["interrupted",tr("已中断","Interrupted")],["quiet",tr("长时间无新请求","No new requests")]];
  return <details className="db-task-alerts">
    <summary>{tr("后台桌面提醒","Desktop alerts")} · {cfg?.enabled?tr("已开启","On"):tr("已关闭","Off")}</summary>
    {error && <span role="alert">{tr("无法读写提醒设置，请检查客户端版本。","Could not access alert settings. Check client version.")}</span>}
    {cfg && <fieldset disabled={busy}>
      {(["enabled","codex","claude","quiet"] as const).map((k,i)=><label key={k}>
        <input type="checkbox" checked={cfg[k]} onChange={()=>void update({[k]:!cfg[k]})}/>
        {[tr("启用桌面提醒","Enable desktop alerts"),"Codex","Claude",tr("Windows 全屏或系统静默时跳过","Skip during Windows fullscreen or quiet mode")][i]}</label>)}
      <div>{flags.map(([value,label])=><label key={value}><input type="checkbox" checked={cfg.events.includes(value)}
        onChange={()=>void update({events:toggle(cfg.events,value)})}/>{label}</label>)}
        {cfg.events.includes("quiet") && <AnalysisSelect name={tr("无新请求时长","Inactivity threshold")} value={String(cfg.minutes)} disabled={busy}
          options={[5,15,30].map(n=>({value:String(n),label:n+tr(" 分钟"," min")}))} onChange={v=>void update({minutes:Number(v)})}/>}
      </div>
      <AnalysisSelect name={tr("项目提醒","Project alerts")} disabled={busy} value=""
        options={[{value:"",label:tr("选择要静默或恢复的项目","Mute or unmute a project")},
          ...[...new Set([...cfg.muted,...projects])].map(p=>({value:p,label:(cfg.muted.includes(p)?tr("恢复","Unmute"):tr("静默","Mute"))+" · "+p}))]}
        onChange={v=>{if(v) void update({muted:toggle(cfg.muted,v)});}}/>
      <small>{tr("仅在客户端运行时，每 30 秒检查近一小时内最新的 32 个主任务。无新请求不代表失败。已静默项目","While running, checks the latest 32 main tasks in the last hour every 30s. Inactivity is not failure. Muted projects")} · {cfg.muted.length}</small>
    </fieldset>}
  </details>;
}
