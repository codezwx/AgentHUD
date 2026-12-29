import { OfficeBoard } from "./OfficeBoard";
import { roomTitle, roomLabel, type RoomLabel } from "./roomDirectory";
import { appearance, isWorking } from "./roster";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { SpeedDevice } from "./types";
import { remoteTasks, taskText } from "./network";
import { formatTpsCompact } from "./format";
import { characterId, type Worker } from "./officeModel";
import { teams } from "./teams";
import { sprite } from "./furnishings";
import windows from "./windows.webp";
import "./roomLife.css";

import type { officeSky } from "./officeSky";
type Sky = ReturnType<typeof officeSky>;

import { areas } from "./Upstairs";
const choices = {
  weather: [
    ["随时间", "Auto"],
    ["晴天", "Clear"],
    ["下雨", "Rain"],
    ["下雪", "Snow"],
    ["日落", "Sunset"],
    ["雷雨", "Storm"], ["实时", "Live"], ["雾", "Fog"], ["多云", "Clouds"],
  ],
  time: [
    ["自动","Auto"], ["清晨","Dawn"], ["白天","Day"], ["黄昏","Dusk"], ["夜晚","Night"],
  ],
  view: [
    ["自动", "Auto"],
    ["海湾", "Coast"],
    ["雪山", "Alps"],
    ["晚霞", "Dusk"],
    ["樱庭", "Garden"],
    ["城市", "City"],
  ],
  floor: [
    ["原木", "Studio"],
    ["胡桃木", "Walnut"],
    ["浅木", "Oak"],
    ["蓝砖", "Slate"],
  ],
  furniture: [
    ["琥珀", "Amber"],
    ["薄荷", "Mint"],
    ["樱花", "Rose"],
    ["黑金", "Noir"],
  ],
  light: [
    ["自然", "Natural"],
    ["暖灯", "Warm"],
    ["冷光", "Cool"],
    ["霓虹", "Neon"],
  ],
  routine: [["自然","Natural"],["活泼","Social"],["安静","Quiet"]],
  cat: [
    ["开启", "On"],
    ["关闭", "Off"],
  ],
};
const names = {
  weather: ["天气", "Sky"], time: ["时段","Time"],
  view: ["窗景", "View"],
  floor: ["地板", "Floor"],
  furniture: ["桌椅", "Desks"],
  light: ["灯光", "Light"],
  routine: ["作息","Routine"],
  cat: ["小猫", "Cat"],
};
type Option = keyof typeof choices;
type Decor = Record<Option, number>;
const defaults: Decor = { weather: 0, time: 0, routine: 0, view: 0, floor: 0, furniture: 0, light: 0, cat: 0 };
const keys = Object.keys(choices) as Option[];
export function useDecor(room: string) {
  const key = "office-decor-v1/" + (room ? "device/" + room : "all");
  const [decor, set] = useState(() => {
    const value = { ...defaults };
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? "{}");
      for (const k of keys) if (Number.isInteger(saved[k]) && choices[k][saved[k]]) value[k] = saved[k];
    } catch {}
    return value;
  });
  function changeDecor(value: Decor) {
    set(value);
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {}
  }
  return [decor, changeDecor] as const;
}
export function RoomPreview({id}:{id:string}) {
  const [decor]=useDecor(id);
  return <span className="room-preview" aria-hidden="true">
    {decor.view>0 && decor.view<5 && <i style={{backgroundImage:"url("+windows+")",backgroundPosition:"center "+(decor.view-1)*100/3+"%"}}/>}
    <b style={sprite(24+decor.furniture)}/>
  </span>;
}
function DeviceIcon({ kind }: { kind: "screen" | "group" | "split" | "close" | "check" }) {
  const paths = {
    screen:"M3 4h18v13H3zM12 17v3m-4 0h8",
    group:"M3 4h13v11H3zM8 20h13V9h-2",
    split:"M3 4h18v16H3zM12 4v16",
    close:"M6 6l12 12M6 18L18 6",
    check:"M5 12l5 5L20 7",
  };
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[kind]} /></svg>;
}

export function DeviceMenu({ rooms, roomId, switchDevice, zh, close, onSplit }: {
  onSplit?: () => void;
  rooms: SpeedDevice[]; roomId: string; switchDevice: (id:string) => void; zh: boolean; close: () => void;
}) {
  const panel = useRef<HTMLElement>(null);
  const online = rooms.filter(d=>!d.lastSeen);
  const multiple = online.length > 1;
  const [labels,setLabels] = useState(()=>new Map(rooms.map(d=>[d.id,roomLabel(d.id)])));
  const [board,showBoard] = useState(false);
  const [sort,order] = useState(false);
  const [editing,edit] = useState("");
  const [failed,error] = useState(false);
  const label=(id:string)=>labels.get(id)??roomLabel(id);
  const update=(id:string,value:RoomLabel)=>{
    try {
      localStorage.setItem("office-label-v1/"+id,JSON.stringify(value));
      setLabels(new Map(labels).set(id,value));error(false);edit("");
    } catch {error(true);}
  };
  const ordered=[...rooms].sort((a,b)=>Number(!!a.lastSeen)-Number(!!b.lastSeen) ||
    Number(!!label(b.id).pinned)-Number(!!label(a.id).pinned) ||
    (sort ? b.tps-a.tps : Number(b.local)-Number(a.local) || roomTitle(a,label(a.id)).localeCompare(roomTitle(b,label(b.id)))));
  const summaries = new Map(remoteTasks(rooms).map(d => [d.id,d.counts]));
  const select = (id:string) => { if (multiple && id !== roomId) switchDevice(id); close(); };
  const title = zh ? "设备" : "Devices";
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Element && !panel.current?.contains(e.target) && !e.target.closest(".device-toggle")) close();
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [close]);
  return <section className="device-panel" ref={panel} role="dialog" aria-label={title}
    onKeyDown={e => {
      if (e.key === "Escape") {
        e.stopPropagation();
        panel.current?.parentElement?.querySelector<HTMLButtonElement>(".device-toggle")?.focus();
        close();
      }
    }}>
    <div className="device-panel-head">
      <strong>{title} · {online.length}</strong>
      <button type="button" className="device-split" onClick={()=>showBoard(!board)}>{board?(zh?"返回房间":"Rooms"):(zh?"任务看板":"Tasks")}</button>
      {!board && multiple && <button type="button" onClick={()=>order(!sort)}>{sort?(zh?"速度 ↓":"Speed ↓"):(zh?"名称 ↑":"Name ↑")}</button>}
      {!board && rooms.length>1 && onSplit && <button type="button" className="device-split" onClick={onSplit}>
        <DeviceIcon kind="split" />{zh ? "分屏查看" : "Split view"}
      </button>}
      <button type="button" className="device-close" aria-label={zh ? "关闭" : "Close"} onClick={close}>
        <DeviceIcon kind="close" />
      </button>
    </div>
    {board ? <OfficeBoard rooms={ordered} zh={zh}/> : <><div className="device-list">
      {multiple && <button type="button" autoFocus={!roomId} aria-pressed={!roomId} onClick={() => select("")}>
        <DeviceIcon kind="group" />
        <span>{zh ? "全部设备" : "All devices"}</span><span>{online.length}</span>
        {!roomId && <DeviceIcon kind="check" />}
      </button>}
      {ordered.map(d => {
        const counts = summaries.get(d.id);
        const selected = !d.lastSeen && (!multiple || roomId === d.id);
        const v=label(d.id);
        const tasks=counts ? counts.done+counts.errors+counts.waiting+counts.interrupted : null;
        return <div className="room-tile" data-offline={!!d.lastSeen} key={d.id}>
          <button type="button" className="room-open" autoFocus={selected} aria-pressed={selected} disabled={!!d.lastSeen} onClick={() => select(d.id)}>
            <DeviceIcon kind="screen" />
            <RoomPreview id={!multiple && d.local ? "" : d.id}/>
            <span className="device-name"><span title={d.name}>{roomTitle(d,v)}</span>
              {d.local && <em>{zh ? "本机" : "Local"}</em>}
            </span>
            <span className="device-rate">{d.lastSeen?(zh?"离线":"Offline"):<>{d.estimated && "≈"}{formatTpsCompact(d.tps)} <span>tok/s</span></>}</span>
            <small className="room-info">{d.lastSeen?new Date(d.lastSeen).toLocaleString():<>
              <i/> {zh?"在线":"Online"}{v.room && " · "+(v.device||d.name)}
              {d.sessions!=null && " · "+d.sessions+(zh?" 会话":" sessions")}
              {tasks!=null && " · "+tasks+(zh?" 个任务":" tasks")}
            </>}</small>
            {counts && <small data-warn={!!(counts.waiting||counts.errors)}>{taskText(counts,zh)}</small>}
          </button>
          <div className="room-tools">
            <button type="button" title={zh?"置顶":"Pin"} data-pin={!!v.pinned} onClick={()=>update(d.id,{...v,pinned:!v.pinned})}>{v.pinned?"★":"☆"}</button>
            <button type="button" title={zh?"编辑本机显示名称":"Edit local names"} onClick={()=>edit(editing===d.id?"":d.id)}>✎</button>
          </div>
          {editing===d.id && <form onSubmit={e=>{
            e.preventDefault(); const data=new FormData(e.currentTarget);
            update(d.id,{...v,device:String(data.get("device")).trim(),room:String(data.get("room")).trim()});
          }}>
            <input name="device" maxLength={28} placeholder={zh?"设备别名":"Device alias"} defaultValue={v.device}/>
            <input name="room" maxLength={28} placeholder={zh?"房间名称":"Room name"} defaultValue={v.room}/>
            <button type="submit">{zh?"保存":"Save"}</button>
          </form>}
        </div>;
      })}
      {failed && <p role="alert">{zh?"本机保存失败":"Local save failed"}</p>}
    </div>
    <p>{summaries.size ? (zh ? "远端任务 · 近 5 分钟" : "Remote tasks · Last 5 min")
      : (!multiple && rooms[0]?.local) ? (zh ? "当前仅本机，接入其他设备后可分屏" : "Local only. Connect another device for split view.")
      : (zh ? "尚未收到远端任务摘要" : "No remote task summaries yet")}</p></>}
  </section>;
}

export function RoomMenu({ decor, changeDecor, zh, close, sky, go, dress }: {
  dress:()=>void;
  go: (area:number)=>void;
  sky: Sky;
  decor: Decor;
  changeDecor: (value: Decor) => void;
  zh: boolean;
  close: () => void;
}) {
  const lang = zh ? 0 : 1;
  return (
    <section
      className="room-panel"
      role="dialog"
      aria-label={zh ? "办公室布置" : "Decorate room"}
      onKeyDown={(e) => {
        if (e.key === "Escape") close();
      }}
    >
      <div>
        <strong>{zh ? "办公室布置" : "Studio settings"}</strong>
        <button onClick={dress}>{zh?"角色衣橱":"Wardrobe"}</button>
        <button onClick={() => changeDecor(defaults)}>{zh ? "还原" : "Reset"}</button>
        <button autoFocus onClick={close}>
          {zh ? "完成" : "Done"}
        </button>
      </div>
      <div data-option="areas"><b>{zh?"二层":"2F"}</b>
        {areas.slice(1).map((names,i)=><button key={i} onClick={()=>go(i+1)}>{names[lang]}</button>)}
      </div>
      {decor.weather===6 && <p className="sky-status" role="status">{sky.live
        ? [sky.live.city, Math.round(sky.live.temp)+"°C",choices.weather[sky.weather][lang],choices.time[sky.phase][lang]].join(" · ")
        : zh?"灵动岛天气暂不可用或已过期，使用本机时段。":"Island weather unavailable or stale. Using local time."}</p>}
      {keys.map((k) => (
        <div key={k} data-option={k}>
          <b>{names[k][lang]}</b>
          {choices[k].map((v, i) => (
            <button key={i} aria-pressed={decor[k] === i} onClick={() => changeDecor({ ...decor, [k]: i })}>
              {v[lang]}
            </button>
          ))}
        </div>
      ))}
    </section>
  );
}

function StudioCat({
  size,
  seats,
  reduced,
  now,
}: {
  size: number;
  seats: (Worker | undefined)[];
  reduced: boolean;
  now: number;
}) {
  const active = seats.map((m, i) => (m ? i : -1)).filter((i) => i >= 0);
  const turn = Math.floor(now / 40000);
  const seat = active.length ? active[turn % active.length] : turn % size;
  // Use the aisle beside the desk while the keyboard is occupied.
  const occupant = seats[seat];
  const busy = !!occupant && isWorking(occupant);
  const x = 110 + (seat % 3) * 198,
    y = busy ? 207 : 288 + Math.floor((seat + 6 - size) / 3) * 161;
  const t = reduced ? 19 : (now % 40000) / 1000;
  // Curved jump from the aisle to the keyboard. The cat's feet define its origin.
  const q = busy ? 0 : Math.min(1, Math.max(0, Math.min(t - 11, 29 - t) / 1.5));
  const onDesk = q === 1;
  const walk = Math.min(1, Math.max(0, Math.min(t, 40 - t) / 11));
  const px = 43 + (x - 43) * Math.min(1, walk * 1.6),
    py =
      193 + (y + (busy ? 0 : 50) - 193) * Math.max(0, (walk - 0.625) / 0.375) - 50 * q - 68 * 4 * q * (1 - q);
  return (
    <div
      className="studio-cat"
      data-nap={onDesk}
      aria-hidden
      style={{
        transform: "translate(" + px + "px," + py + "px)",
        zIndex: q > 0 ? 490 : Math.round(py),
      }}
    >
      <i
        className="cat-art"
        style={{ ...sprite(onDesk ? 23 : q > 0 ? 22 : 18), transform: t > 29 ? "scaleX(-1)" : "none" }}
        data-walk={q === 0 && walk < 1}
      />
      {onDesk && <small>z Z</small>}
    </div>
  );
}

export function RoomLife({
  decor,
  now,
  size,
  seats,
  reduced,
  sky,
}: {
  sky: Sky;
  decor: Decor;
  now: number;
  size: number;
  seats: (Worker | undefined)[];
  reduced: boolean;
}) {
  const {weather} = sky;
  const view = decor.view || (weather === 4 ? 3 : weather === 1 ? 1 : weather === 3 ? 2 : 0);
  return (
    <>
      <div className="studio-floor" aria-hidden />
      <div className="studio-window" data-weather={weather} data-still={reduced} aria-hidden>
        {view > 0 && view < 5 && (
          <i
            className="studio-panorama"
            style={{
              backgroundImage: "url(" + windows + ")",
              backgroundPosition: ["", "50% 0%", "50% 33.33%", "33% 66.67%", "66% 100%"][view],
            }}
          />
        )}
        {[2, 3, 5].includes(weather) && <i className="studio-precip" />}
        {weather === 5 && <i className="studio-lightning" />}
        {view > 0 && view < 5 && <i className="window-bars" />}
      </div>
      <div className="studio-sofa" aria-hidden style={sprite(24 + decor.furniture)} />
      {seats.map((m, i) => (
        <i
          className="studio-chair"
          key={i}
          data-owned={!!m}
          style={{
            left: 62 + (i % 3) * 198,
            top: 206 + Math.floor((i + 6 - size) / 3) * 161,
            zIndex: 245 + Math.floor((i + 6 - size) / 3) * 161,
          }}
        />
      ))}
      {decor.cat === 0 && <StudioCat {...{ size, seats, reduced, now }} />}
      <div className="daylight" aria-hidden />
      <div className="room-light" aria-hidden />
    </>
  );
}
export function DeskLife({ m, idle, zh }: { m: Worker; idle: boolean; zh: boolean }) {
  const id = characterId(appearance(m)?.packId);
  return (
    <>
      {id && (
        <span
          className="desk-charm"
          data-idle={idle ? teams[id].idle : undefined}
          aria-hidden
          style={
            { ...sprite(teams[id].slot), "--sway": ((teams[id].slot % 5) - 2) * 4 + "deg" } as CSSProperties
          }
          data-charm={id}
        />
      )}
      {!!m.helpers && (
        <span className="desk-assistants" aria-label={zh ? "派出的助手" : "Delegated helpers"}>
          {Array.from({ length: Math.min(3, m.helpers) }, (_, i) => (
            <i key={i} style={{ ...sprite(17), animationDelay: i * 0.16 + "s" }} />
          ))}
          {m.helpers > 3 && <small>+{m.helpers - 3}</small>}
        </span>
      )}
    </>
  );
}
