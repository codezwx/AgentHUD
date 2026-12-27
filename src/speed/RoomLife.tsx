import { appearance, isWorking } from "./roster";
import { useState, type CSSProperties } from "react";
import type { SpeedDevice } from "./types";
import { remoteTasks, taskText } from "./network";
import { formatTpsCompact } from "./format";
import { characterId, type Worker } from "./officeModel";
import { teams } from "./teams";
import { sprite } from "./furnishings";
import windows from "./windows.webp";
import "./roomLife.css";

const choices = {
  weather: [
    ["随时间", "Auto"],
    ["晴天", "Clear"],
    ["下雨", "Rain"],
    ["下雪", "Snow"],
    ["日落", "Sunset"],
    ["雷雨", "Storm"],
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
  cat: [
    ["开启", "On"],
    ["关闭", "Off"],
  ],
};
const names = {
  weather: ["天气", "Sky"],
  view: ["窗景", "View"],
  floor: ["地板", "Floor"],
  furniture: ["桌椅", "Desks"],
  light: ["灯光", "Light"],
  cat: ["小猫", "Cat"],
};
type Option = keyof typeof choices;
type Decor = Record<Option, number>;
const defaults: Decor = { weather: 0, view: 0, floor: 0, furniture: 0, light: 0, cat: 0 };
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
export function DeviceMenu({ rooms, roomId, switchDevice, zh, close }: {
  rooms: SpeedDevice[]; roomId: string; switchDevice: (id:string) => void; zh: boolean; close: () => void;
}) {
  const summaries = new Map(remoteTasks(rooms).map(d => [d.id,d.counts]));
  const select = (id:string) => { switchDevice(id); close(); };
  const title = zh ? "设备房间" : "Device rooms";
  return <section className="room-panel device-panel" role="dialog" aria-label={title}
    onKeyDown={e => { if (e.key === "Escape") close(); }}>
    <div>
      <strong>{title} · {rooms.length}</strong>
      <button type="button" autoFocus onClick={close}>{zh ? "完成" : "Done"}</button>
    </div>
    <section className="room-task-summary">
      <button type="button" aria-pressed={!roomId} onClick={() => select("")}>{zh ? "全部设备" : "All devices"}</button>
      {rooms.map(d => {
        const counts = summaries.get(d.id);
        return <button type="button" key={d.id} aria-pressed={roomId === d.id} onClick={() => select(d.id)}>
          <span title={d.name}>{d.name || d.id.slice(0,8)}{d.local && (zh ? " · 本机" : " · Local")}</span>
          <span>{d.estimated && "≈"}{formatTpsCompact(d.tps)} tok/s</span>
          {counts && <small>{taskText(counts,zh)}</small>}
        </button>;
      })}
    </section>
    {!!summaries.size && <small>{zh ? "远端任务 · 近 5 分钟" : "Remote tasks · last 5 min"}</small>}
  </section>;
}

export function RoomMenu({ decor, changeDecor, zh, close }: {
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
        <button onClick={() => changeDecor(defaults)}>{zh ? "还原" : "Reset"}</button>
        <button autoFocus onClick={close}>
          {zh ? "完成" : "Done"}
        </button>
      </div>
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
}: {
  decor: Decor;
  now: number;
  size: number;
  seats: (Worker | undefined)[];
  reduced: boolean;
}) {
  const hour = new Date(now).getHours();
  const weather = decor.weather || (hour === 17 || hour === 18 ? 4 : hour >= 8 && hour < 17 ? 1 : 0);
  const view = decor.view || (weather === 4 ? 3 : weather === 1 ? 1 : weather === 3 ? 2 : 0);
  return (
    <>
      <div className="studio-floor" aria-hidden />
      <div className="studio-window" data-weather={weather} aria-hidden>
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
