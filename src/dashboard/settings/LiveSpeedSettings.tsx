import { useEffect, useState } from "react";
import { getSyncConfig, listRemoteDevices } from "../../api";
import { getSpeedHudSnapshot } from "../../speed/api";
import { formatTpsCompact } from "../../speed/format";
import { networkLabel, remoteTasks, sharingDiagnosis, taskText } from "../../speed/network";
import type { SpeedHudConfig, SpeedHudSnapshot } from "../../speed/types";
import { useI18n } from "../../i18n";
import { ToggleSwitch } from "./controls";
import { SharingPreview } from "../SharingPreview";

export function LiveSpeedSettings({config, disabled, update, onOpenRemoteTasks}:{
  onOpenRemoteTasks: () => void;
  config: SpeedHudConfig;
  disabled: boolean;
  update: (patch: Partial<SpeedHudConfig>) => Promise<void>;
}) {
  const {t,locale}=useI18n();
  const [registered,setRegistered]=useState<{id:string;name:string}[]>([]);
  const [network,setNetwork]=useState<SpeedHudSnapshot["network"]>();
  const [error,setError]=useState(false);
  const enabled=!!config.liveSync;
  const scope=config.speedScope ?? "all";
  const selected=config.speedDevices ?? [];

  useEffect(()=>{
    if(!enabled) { setNetwork(undefined); return; }
    let stopped=false;
    let timer=0;
    async function poll() {
      try {
        const s=await getSpeedHudSnapshot();
        if (!stopped) setNetwork(s.network);
      } catch { if(!stopped) setNetwork({devices:[],status:"offline"}); }
      if(!stopped) timer=window.setTimeout(poll,1000);
    }
    void poll();
    return ()=>{stopped=true;window.clearTimeout(timer);};
  },[enabled]);

  useEffect(()=>{
    if(!enabled) return;
    let stopped=false;
    let timer=0;
    async function refresh() {
      try {
        const cfg=await getSyncConfig();
        const devices=cfg.enabled && cfg.device_id ? await listRemoteDevices() : [];
        if(!stopped) {
          setRegistered(devices.map(d=>({id:d.device_id,name:d.device_name})));
          setError(false);
        }
      } catch {
        if(!stopped) setError(true);
      }
      if(!stopped) timer=window.setTimeout(refresh,30000);
    }
    void refresh();
    return ()=>{stopped=true;window.clearTimeout(timer);};
  },[enabled,scope]);

  const online=network?.devices ?? [];
  const zh = locale === "zh";
  const connected = network?.status === "ws" || network?.status === "http";
  const counts = enabled && connected && config.liveTasks ? remoteTasks(online) : [];
  const diagnosis = sharingDiagnosis(config, network, zh);
  const devices=[...online,...registered.filter(r=>!online.some(o=>o.id===r.id))];
  const local=online.find(d=>d.local);
  return <>
    <section className="db-set-row">
      <div className="db-set-row__text">
        <h2 className="db-set-row__title">{t("speedHud.live")}</h2>
        <p className="db-set-row__desc">{t("speedHud.liveHint")}</p>
        {!enabled && <p className="db-set-row__desc">{diagnosis}</p>}
        <SharingPreview sharing={enabled && !!config.liveTasks}
          details={enabled && !!config.liveTasks && !!config.liveTaskDetails} />
      </div>
      <ToggleSwitch checked={enabled} disabled={disabled} title={t("speedHud.live")}
        onChange={liveSync=>void update(liveSync ? {liveSync} : {liveSync,liveTasks:false,liveTaskDetails:false,liveTaskAlerts:null})}/>
    </section>
    {enabled && <section className="db-set-row">
      <div className="db-set-row__text">
        <h2 className="db-set-row__title">{t("speedHud.liveTasks")}</h2>
        <p className="db-set-row__desc">{t("speedHud.liveTasksHint")}</p>
        <p className="db-set-row__desc" role="status"><strong>{zh ? "连接与共享诊断" : "Connection and sharing"}</strong> · {diagnosis}</p>
        <p className="db-set-row__desc">
          {config.liveTasks
            ? <button type="button" className="db-linkbtn" onClick={onOpenRemoteTasks}>
                {zh ? "在任务中心查看远端任务 →" : "View remote tasks in Task Center →"}
              </button>
            : (zh ? "开启后可在「会话 → 任务中心」查看" : "After enabling, open Sessions → Task Center")}
          {zh ? "　也可在「办公室 → 设备」查看近 5 分钟的数量。" : " · See the last 5 minutes in Office → Devices."}
        </p>
      </div>
      <ToggleSwitch checked={!!config.liveTasks} disabled={disabled} title={t("speedHud.liveTasks")}
        onChange={liveTasks=>void update(liveTasks ? {liveTasks} : {liveTasks,liveTaskDetails:false,liveTaskAlerts:null})}/>
    </section>}
    {enabled && config.liveTasks && <section className="db-set-row">
      <div>
        <h2 className="db-set-row__title">{zh?"共享办公室项目明细":"Share office project details"}</h2>
        <p className="db-set-row__desc">{zh?"额外向自托管同步服务器发送近期项目文件夹名、平台、状态和时长。同一服务器上双方都开启此项的设备可查看，统计范围只限制接收。需要更新服务端，关闭悬浮窗仍会共享。":"Adds recent project folder names, platforms, state and duration to the self-hosted exchange. Both devices must opt in. Scope only controls reception. Update the server. Sharing continues with the HUD closed."}</p>
      </div>
      <ToggleSwitch checked={!!config.liveTaskDetails} disabled={disabled} title={zh?"共享办公室项目明细":"Share office project details"}
        onChange={liveTaskDetails=>void update({liveTaskDetails})}/>
    </section>}
    {enabled && config.liveTasks && <section className="db-set-row">
      <div className="db-set-row__text">
        <h2 className="db-set-row__title">{t("speedHud.liveTaskAlerts")}</h2>
        <p className="db-set-row__desc">{t("speedHud.liveTaskAlertsHint")}</p>
      </div>
      <ToggleSwitch checked={!!config.liveTaskAlerts} disabled={disabled} title={t("speedHud.liveTaskAlerts")}
        onChange={on=>void update({liveTaskAlerts:on ? locale : null})}/>
    </section>}
    {enabled && <section className="db-set-row db-set-row--block">
      <div className="db-set-row__text">
        <h2 className="db-set-row__title">{t("speedHud.scope")}</h2>
        <p className="db-set-row__desc">{networkLabel(network?.status ?? "connecting",locale==="zh")} · {t("speedHud.scopeHint")}</p>
      </div>
      <div className="db-seg db-set-seg" role="radiogroup" aria-label={t("speedHud.scope")}>
        {(["local","all","selected"] as const).map(key=>
          <button type="button" key={key} role="radio" aria-checked={scope===key}
            disabled={disabled || (key==="selected" && !devices.length)}
            className={"db-seg__btn"+(scope===key?" db-seg__btn--active":"")}
            onClick={()=>void update({speedScope:key,...(key==="selected" && !devices.some(d=>selected.includes(d.id)) ?
              {speedDevices:[local?.id ?? devices[0].id]}:{})})}>
            {t(`speedHud.scope.${key}`)}
          </button>)}
      </div>
      <div className="speed-device-grid">
        {devices.map(d=>{
          const live=online.find(o=>o.id===d.id);
          const checked=scope==="local"?!!live?.local:scope==="all" || selected.includes(d.id);
          const row = counts.find(item => item.id === d.id);
          const status = !connected ? networkLabel(network?.status ?? "connecting",zh)
            : !live ? t("speedHud.offline")
            : !checked ? (zh ? "已排除" : "Excluded")
            : !config.liveTasks ? (zh ? "任务共享关闭" : "Task sharing off")
            : live.local ? (zh ? "已启用本机共享" : "Sharing enabled locally")
            : row ? taskText(row.counts,zh) : (zh ? "在线，未收到摘要" : "Online, no summary");
          return <label key={d.id} className="speed-device-option">
            <input type="checkbox" checked={checked}
              disabled={disabled || scope!=="selected" || (checked && devices.filter(x=>selected.includes(x.id)).length<=1)}
              onChange={()=>void update({speedDevices:checked?selected.filter(id=>id!==d.id):[...selected,d.id]})}/>
            <span>{d.name || d.id.slice(0,8)} {live?.local && "("+t("speedHud.local")+")"}</span>
            <strong>{live?(live.estimated?"≈":"")+formatTpsCompact(live.tps)+" tok/s":"—"}</strong>
            <small>{status}</small>
          </label>;
        })}
      </div>
      {error && <p className="db-set-row__desc">{t("speedHud.deviceError")}</p>}
    </section>}
  </>;
}
