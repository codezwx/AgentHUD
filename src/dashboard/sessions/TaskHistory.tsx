import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../../i18n";
import type { SessionFeed } from "../../types";
import "./taskCenter.css";

export type Archive = { feed: SessionFeed; matches: string[]; partial: boolean; day: string; term: string };

export function TaskHistory({ value, onChange }: { value: Archive | null; onChange: (v:Archive|null)=>void }) {
  const zh = useI18n().locale === "zh";
  const now = new Date();
  const today = new Date(+now - now.getTimezoneOffset()*60000).toISOString().slice(0,10);
  const [day,date] = useState(value?.day ?? today);
  const [term,search] = useState(value?.term ?? "");
  const [busy,setBusy] = useState(false);
  const [failed,setFailed] = useState(false);
  async function run() {
    setBusy(true);
    setFailed(false);
    try {
      const end = +new Date(day+"T23:59:59.999");
      const result = await invoke<Archive>("get_task_history",{ end, term:term.trim() });
      onChange({...result,day,term:term.trim()});
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }
  return <details className="db-archive" open={!!value || undefined}>
    <summary>{zh?"任务历史":"Task history"} {value && " · "+value.day+(value.term?" · "+value.term:"")}</summary>
    <form className="db-history-fields" onSubmit={e=>{e.preventDefault(); if (!busy) void run();}}>
      <input type="date" required className="db-search" aria-label={zh?"活动日期":"Activity date"} max={today} min="1970-01-02" value={day} onChange={e=>date(e.target.value)} />
      <input type="search" className="db-search" maxLength={120} value={term} onChange={e=>search(e.target.value)}
        placeholder={zh?"搜索用户消息（可选）":"User message (optional)"} />
      <button className="db-btn" disabled={busy}>{busy?"…":zh?"查询当天":"Search day"}</button>
      {value && <button className="db-linkbtn" type="button" disabled={busy} onClick={()=>{onChange(null);search("");setFailed(false);}}>{zh?"返回实时":"Back to live"}</button>}
    </form>
    <small>{zh?"本机索引快照 · 消息仅搜索 Codex / Claude 可定位的用户输入，单文件最多读末尾 16 MB，共 128 MB。":"Local snapshot · Indexed Codex / Claude user messages only, last 16 MB per file, 128 MB total."}</small>
    {failed && <p role="alert">{zh?"查询失败，仍显示上次结果":"Query failed, previous results retained"}</p>}
    {value?.partial && <p role="status">{zh?"部分日志过长或不可用，消息结果可能不完整":"Some logs were too large or unavailable. Matches may be incomplete."}</p>}
  </details>;
}
