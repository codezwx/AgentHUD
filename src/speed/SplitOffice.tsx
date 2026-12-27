import { useRef, useState } from "react";
import { TaskSignal } from "./TaskSignal";
import { Portrait } from "./OfficeActor";
import { SeatedPortrait } from "./SeatedPortrait";
import { characterId } from "./officeModel";
import { typingAsset } from "./rig/typingPose";
import type { RigPlayer } from "./rig/RigPlayer";
import { roster, appearance, isWorking, dressSolo, officePack, type Member } from "./roster";
import { roomActive, remoteTasks, taskText } from "./network";
import { formatTpsCompact } from "./format";
import type { SpeedCharacterPack, SpeedDevice, SpeedHudSnapshot } from "./types";
import type { VendorDef } from "./vendors";
import "./splitOffice.css";

export function splitPage(rooms: SpeedDevice[], page: number) {
  const ordered = rooms.filter(d => d.included && d.models)
    .sort((a,b) => Number(b.local)-Number(a.local) || a.id.localeCompare(b.id));
  const pages = Math.max(1, Math.ceil(ordered.length/4));
  const current = Math.min(page, pages-1);
  return { current, pages, visible: ordered.slice(current*4, current*4+4) };
}

function SplitDesk({ member, seat, pack, reduced, zh }: {
  member: Member; seat: number; pack?: SpeedCharacterPack; reduced?: boolean; zh: boolean;
}) {
  const team = characterId(pack?.id ?? appearance(member)?.packId);
  const working = isWorking(member);
  const [ready, setReady] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const player = useRef<RigPlayer>(null);
  const [, setPose] = useState<string | null>(null);
  const animated = working && !reduced;
  return <span className="split-desk">
    <span className="split-actor">
      {team && pack?.origin !== "extra" ? <>
        {/* The first cel of the same atlas is also the still image for idle and reduced motion. */}
        {(!ready || !animated) && <span className="split-still" style={{ backgroundImage:`url("${typingAsset(team)}")` }} />}
        {animated && <SeatedPortrait team={team} seat={seat} stage={stage} active visible={ready}
          ready={setReady} working tps={member.tps} closeUp={false} />}
      </> : pack ? <Portrait id={pack.id} pack={pack} ready={setPose} player={player} direction={1}
        reduced={!!reduced} tps={member.tps} action={working ? "work" : "pause"} zh={zh} /> :
        <span className="split-unknown">{member.name.slice(0,1)}</span>}
    </span>
    <b>{member.vendor?.en || member.name}</b>
  </span>;
}

export function SplitOffice({ rooms, snapshot, vendors, zh, select, reduced, packs = [], favorite }: {
  packs?: SpeedCharacterPack[]; favorite?: VendorDef;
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
        const rows = dressSolo(roster(snapshot,vendors,d), favorite);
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
            {rows.slice(0,3).map((m, i) => <SplitDesk key={m.id} member={m} seat={i}
              pack={officePack(m,packs)} reduced={reduced} zh={zh} />)}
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
