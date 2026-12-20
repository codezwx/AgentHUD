import { useEffect, useRef, useState, type CSSProperties } from "react";
import { characterId } from "./officeModel";
import { teams, characterPaint } from "./teams";
import {
  cityDesigns,
  broadcasts,
  periods,
  timeKey,
  readLighting,
  localPeriod,
  lightName,
  type Lighting,
  type Period,
  type CityId,
} from "./cityDesign";
import { sites, flowRate } from "./cityModel";
import { VENDORS } from "./vendors";
import { FeaturedArt, paint } from "./MonitorArt";
import { appearance, type Member } from "./roster";

export function useDaylight() {
  const [mode, pick] = useState<Lighting>(readLighting);
  const [clock, update] = useState(() => localPeriod(new Date().getHours()));
  useEffect(() => {
    const sample = () => update(localPeriod(new Date().getHours()));
    const sync = (e: StorageEvent) => {
      if (e.key === timeKey) pick(readLighting());
    };
    document.addEventListener("visibilitychange", sample);
    window.addEventListener("storage", sync);
    const timer = window.setInterval(sample, 30000);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", sample);
      window.removeEventListener("storage", sync);
    };
  }, []);
  function advance() {
    const next = periods[(periods.indexOf(mode) + 1) % periods.length];
    pick(next);
    try {
      localStorage.setItem(timeKey, next);
    } catch {
      /* in memory */
    }
  }
  return { mode, advance, period: mode === "auto" ? clock : mode };
}
export function DaySwitch({ sky, zh }: { sky: ReturnType<typeof useDaylight>; zh: boolean }) {
  const { advance, mode, period } = sky;
  const label = lightName[period][zh ? 0 : 1];
  return (
    <button
      onClick={advance}
      title={
        (zh ? "切换时段 · " : "Change time · ") +
        (mode === "auto" ? lightName.auto[zh ? 0 : 1] + " · " : "") +
        label
      }
      data-time={mode}
    >
      <svg
        viewBox="0 0 24 24"
        stroke="currentColor"
        strokeWidth="1.8"
        fill="none"
        strokeLinecap="round"
        aria-hidden
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M12 6v6l4 2" />
      </svg>
      {mode === "auto" ? <>{lightName.auto[zh ? 0 : 1]}</> : label}
    </button>
  );
}
export function DayScene({ period }: { period: Period }) {
  const [shown, reveal] = useState(period);
  const path = (key: Period) => "./city/" + (key === "night" ? "orbit.png" : key + ".webp");
  return (
    <div className="sky-plates">
      <img className="orbit-backdrop" src={path(shown)} alt="" draggable={false} />
      {period !== shown && (
        <img
          key={period}
          className="orbit-backdrop new-sky"
          src={path(period)}
          alt=""
          onLoad={(e) => {
            if (matchMedia("(prefers-reduced-motion: reduce)").matches) reveal(period);
            else e.currentTarget.dataset.loaded = "true";
          }}
          onAnimationEnd={() => reveal(period)}
        />
      )}
    </div>
  );
}

export function CitySprite({ id, craft = false }: { id: CityId; craft?: boolean }) {
  const { sheet, tower, craft: jet } = cityDesigns[id];
  const [x, y, r, b] = craft ? jet : tower;
  const w = r - x,
    h = b - y;
  return (
    <span
      className={"city-sprite " + (craft ? "ship" : "tower")}
      data-design={id}
      aria-hidden
      style={{ aspectRatio: w + "/" + h }}
    >
      <img
        draggable={false}
        alt=""
        src={"./city/" + (craft ? "fleet" : "ports") + "-" + sheet + ".webp"}
        style={{
          width: (100 * (craft ? 1536 : 1024)) / w + "%",
          left: (-100 * x) / w + "%",
          top: (-100 * y) / h + "%",
        }}
      />
    </span>
  );
}

export const identity = (m: Member): CityId => characterId(appearance(m)?.packId) ?? "neutral";
export function siteStyle(m: Member, i: number) {
  const [x, y] = sites[i];
  return {
    ...paint(m),
    left: x / 15.36 + "%",
    top: y / 10.24 + "%",
    "--site": (i === 0 ? 15.6 : i < 3 ? 13.8 : 12) + "%",
    "--light": 0.26 + 0.7 * flowRate(m.tps * 4),
  } as CSSProperties;
}

export function Port({ model, index, active }: { model: Member; index: number; active: boolean }) {
  const id = identity(model);
  return (
    <div className="city-port" style={siteStyle(model, index)} data-selected={active} data-slot={index}>
      <div className="port-mirror">
        <CitySprite id={id} />
      </div>
      <CitySprite id={id} />
      <i className="pier" />
      <i className="roof-beacon" />
    </div>
  );
}

function Flight({ model, primary, lane }: { model: Member; primary: boolean; lane: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const id = identity(model);
  useEffect(() => {
    // A late arrival joins the same 20-second cycle as the other traffic.
    const flight = ref.current?.getAnimations()[0];
    if (flight && !primary) flight.currentTime = performance.now() % 20000;
  }, [primary]);
  useEffect(() => {
    if (!primary) return;
    const flight = ref.current?.getAnimations()[0];
    flight?.updatePlaybackRate(0.74 + flowRate(model.tps * 3) * 0.84);
  }, [model.tps, primary]);
  return (
    <div
      ref={ref}
      className={"city-flight " + (primary ? "main-flight" : "")}
      data-lane={lane}
      style={paint(model)}
    >
      <div className="flight-body">
        <i />
        <CitySprite id={id} craft />
      </div>
    </div>
  );
}
export function Skyline({ district, selected }: { district: (Member | undefined)[]; selected?: Member }) {
  // Spaced formation runs at one speed. Only the high lane tracks individual throughput.
  const others = district.filter((m): m is Member => !!m && m !== selected);
  return (
    <>
      {others.map((m, i) => (
        <Flight key={i} model={m} lane={i} primary={false} />
      ))}
      {district.map((m, i) => m && <Port key={m.id} model={m} index={i} active={m === selected} />)}
      {selected && <Flight key={selected.id} model={selected} lane={0} primary />}
    </>
  );
}

const gallery = VENDORS.flatMap((v) => {
  const id = characterId(v.packId);
  return id ? [{ id, v }] : [];
});
export function HarborGuide({
  initial,
  expanded,
  close,
  zh,
  period,
}: {
  initial: CityId;
  expanded: boolean;
  close: () => void;
  zh: boolean;
  period: Period;
}) {
  const [onAir, broadcast] = useState(expanded);
  const [index, pick] = useState(() =>
    Math.max(
      0,
      gallery.findIndex((g) => g.id === initial),
    ),
  );
  const { id, v } = gallery[index],
    art = cityDesigns[id],
    l = zh ? 0 : 1;
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const flip = (step: number) => pick((i) => (i + step + gallery.length) % gallery.length);
  return (
    <dialog
      className="harbor-guide"
      ref={ref}
      onCancel={close}
      aria-label={zh ? "都市图鉴" : "City atlas"}
      style={{ "--paint": characterPaint(id, v.accent2) } as CSSProperties}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          flip(e.key === "ArrowLeft" ? -1 : 1);
        }
      }}
    >
      <DayScene period={period} />
      <div className="guide-title">
        <strong>{onAir ? (zh ? "全息广告" : "Holo display") : zh ? "都市图鉴" : "City atlas"}</strong>
        <small>
          {String(index + 1).padStart(2, "0")} / {gallery.length}
        </small>
        <button onClick={close} aria-label={zh ? "关闭图鉴" : "Close atlas"}>
          ×
        </button>
      </div>
      {onAir ? (
        <div className="guide-art guide-ad">
          <FeaturedArt
            target={{ id, name: v.en, source: "", color: v.accent2, vendor: v }}
            paused={false}
            cheer
            zh={zh}
          />
          <div key={id} className="ad-copy">
            <small>◆ ORBIT CITY　/　{v.en.toUpperCase()}</small>
            <b>{art.port[l]}</b>
            <span>{broadcasts[id][l]}</span>
            <CitySprite id={id} craft />
          </div>
          <i aria-hidden />
        </div>
      ) : (
        <div key={id} className="guide-art">
          <div className="guide-building">
            <CitySprite id={id} />
            <b>{art.port[l]}</b>
          </div>
          <div className="guide-portrait">
            <img alt={v.en} src={"./race/" + id + ".webp"} />
          </div>
          <div className="guide-craft">
            <CitySprite id={id} craft />
            <b>{art.ship[l]}</b>
          </div>
        </div>
      )}
      <div className="guide-name">
        <button onClick={() => flip(-1)} aria-label={zh ? "上一位" : "Previous"}>
          ‹
        </button>
        <strong>{zh ? v.zh : v.en}</strong>
        <span>{teams[id].motif[l]}</span>
        <button onClick={() => flip(1)} aria-label={zh ? "下一位" : "Next"}>
          ›
        </button>
      </div>
      <div className="guide-roster">
        {gallery.map(({ id: role, v: vendor }, i) => (
          <button key={role} aria-pressed={id === role} data-role={role} onClick={() => pick(i)}>
            {zh ? vendor.zh : vendor.en}
          </button>
        ))}
        <button className="ad-toggle" aria-pressed={onAir} onClick={() => broadcast(!onAir)}>
          {onAir ? (zh ? "看建筑" : "Atlas") : zh ? "全息广告" : "Holo ad"}
        </button>
      </div>
    </dialog>
  );
}
