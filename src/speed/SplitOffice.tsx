import { useState } from "react";
import { TaskSignal } from "./TaskSignal";
import { Chibi } from "./OfficeCharacter";
import { roster, appearance, isWorking } from "./roster";
import { roomActive, remoteTasks, taskText } from "./network";
import { formatTpsCompact } from "./format";
import type { SpeedDevice, SpeedHudSnapshot } from "./types";
import type { VendorDef } from "./vendors";
import "./splitOffice.css";

export function splitPage(rooms: SpeedDevice[], page: number) {
  const ordered = rooms.filter(d => d.included && d.models)
    .sort((a,b) => Number(b.local)-Number(a.local) || a.id.localeCompare(b.id));
  const pages = Math.max(1, Math.ceil(ordered.length/4));
  const current = Math.min(page, pages-1);
  return { current, pages, visible: ordered.slice(current*4, current*4+4) };
}

export function SplitOffice({ rooms, snapshot, vendors, zh, select, reduced }: {
  rooms: SpeedDevice[]; snapshot: SpeedHudSnapshot | null; vendors: VendorDef[];
  zh: boolean; select: (id:string) => void; reduced: boolean;
}) {
  const [page,setPage] = useState(0);
  const {current,pages,visible} = splitPage(rooms,page);
  const summaries = new Map(remoteTasks(visible).map(d => [d.id,d.counts]));
  return <>
    <div className="office-navigation">
      <button type="button" onClick={() => select("")}>{zh ? "退出分屏" : "Exit split view"}</button>
    </div>
    <div className="split-office" data-size={visible.length} data-reduced={reduced}>
      {visible.map(d => {
        const rows = roster(snapshot,vendors,d);
        const active = roomActive(d) || rows.some(m => m.taskActive);
        const counts = summaries.get(d.id);
        return <button type="button" className="split-room" key={d.id} onClick={() => select(d.id)}
          data-active={active} title={d.name + (counts ? " · " + taskText(counts,zh) : "")}>
          <span className="split-title">
            <b>{d.name || d.id.slice(0,8)}</b>
            {d.local && <small>{zh ? "本机" : "Local"}</small>}
            <strong>{d.estimated && "≈"}{formatTpsCompact(d.tps)} t/s</strong>
          </span>
          <span className="split-scene">
            {!rows.length && <em>{zh ? "空闲" : "Idle"}</em>}
            {rows.slice(0,3).map(m => <span key={m.id} className="split-desk">
              <Chibi packId={appearance(m)?.packId} color={m.color} motion={isWorking(m) ? "work" : "pause"} />
              <b>{m.vendor?.en || m.name}</b>
            </span>)}
          </span>
          <span className="split-summary">
            <span>{rows.length} {zh ? "个工位" : rows.length === 1 ? "desk" : "desks"}</span>
            {counts && <>
              <TaskSignal waiting={counts.waiting} errors={counts.errors} reduced={reduced} />
              <b data-active={counts.waiting > 0}>{zh ? "等待 " : "Waiting "}{counts.waiting}</b>
              <b data-active={counts.errors > 0}>{zh ? "出错 " : "Errors "}{counts.errors}</b>
            </>}
          </span>
        </button>;
      })}
    </div>
    <footer data-tauri-drag-region="">
      <span>{zh ? "点击房间查看设备 · 每间展示前 3 个工位" : "Open a room for details · Up to 3 desks each"}</span>
      {pages > 1 && <button type="button" onClick={() => setPage((current+1)%pages)}>{current+1} / {pages} →</button>}
    </footer>
  </>;
}
