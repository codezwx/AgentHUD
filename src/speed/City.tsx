import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { SpeedHudSnapshot } from "./types";
import { getSpeedHudSnapshot } from "./api";
import { VENDORS } from "./vendors";
import { actionLabel, roster, snapshotActive, type Member } from "./roster";
import { formatTpsCompact } from "./format";
import { FeaturedArt, Portrait, paint } from "./MonitorArt";
import { IS_TAURI } from "./preview";
import { cityOrder, readWeather, sites, weatherKey, weatherNames, type Weather } from "./cityModel";
import { HarborLights, SkyRail, Ferry } from "./CityMotion";
import { DayScene, DaySwitch, HarborGuide, identity, siteStyle, Skyline, useDaylight } from "./CityHarbor";
import { cityDesigns, type Period } from "./cityDesign";
import "./city.css";
import "./cityHarbor.css";

const drag = { "data-tauri-drag-region": "" };
function useDistricts(rows: Member[]) {
  const prior = useRef<string[]>([]);
  const order = useMemo(() => cityOrder(prior.current, rows), [rows]);
  useEffect(() => {
    prior.current = order;
  }, [order]);
  const [chosen, select] = useState("");
  const index = order.indexOf(chosen);
  const id = chosen && index >= 0 ? chosen : (order.find(Boolean) ?? "");
  useEffect(() => {
    if (chosen !== id) select(id);
  }, [chosen, id]);
  const page = Math.max(0, Math.floor(order.indexOf(id) / sites.length));
  const addresses = new Map(rows.map((m) => [m.id, m]));
  const district = sites.map((_, i) => addresses.get(order[page * sites.length + i]));
  const pages = order.length / sites.length;
  function flip(step: number) {
    const first = ((page + step + pages) % pages) * sites.length;
    select(order.slice(first, first + sites.length).find(Boolean) ?? "");
  }
  return { district, page, pages, flip, selected: addresses.get(id), select };
}

function useSky() {
  const [weather, set] = useState<Weather>(readWeather);
  useEffect(() => {
    function sync(e: StorageEvent) {
      if (e.key === weatherKey) set(readWeather());
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  function change() {
    const next = weather === "clear" ? "rain" : weather === "rain" ? "snow" : "clear";
    set(next);
    try {
      localStorage.setItem(weatherKey, next);
    } catch {
      /* use the window preference */
    }
  }
  return { weather, change };
}

function Panorama({
  district,
  weather,
  tps,
  record,
  period,
  selected,
  children,
}: {
  district: (Member | undefined)[];
  weather: Weather;
  tps: number;
  record: boolean;
  period: Period;
  selected?: Member;
  children?: ReactNode;
}) {
  return (
    <div className="orbit-view" data-weather={weather} data-period={period} {...drag}>
      <DayScene period={period} />
      <Skyline district={district} selected={selected ?? district.find(Boolean)} />
      <HarborLights
        night={period === "night"}
        district={district}
        weather={weather}
        tps={tps}
        record={record}
      />
      <Ferry model={selected ?? district.find(Boolean)} />
      <SkyRail tps={tps} />
      {children}
    </div>
  );
}

function OrbitIcon() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden fill="none" stroke="currentColor" strokeWidth="2.4">
      <circle cx="24" cy="24" r="16" />
      <ellipse cx="24" cy="24" rx="24" ry="6" transform="rotate(-28 24 24)" />
      <path d="M33 2l2 6 6 2-6 2-2 6-2-6-6-2 6-2Z" fill="white" stroke="none" />
    </svg>
  );
}
const title = (m: Member, zh: boolean) => (zh ? m.vendor?.zh : m.vendor?.en) ?? m.name;
const speed = (m: Member) => (m.estimated ? "≈" : "") + formatTpsCompact(m.tps);
function Lamp({
  m,
  index,
  selected,
  choose,
  zh,
}: {
  m: Member;
  index: number;
  selected: boolean;
  choose: () => void;
  zh: boolean;
}) {
  const design = cityDesigns[identity(m)];
  return (
    <button
      className="city-lamp"
      data-site={index}
      aria-pressed={selected}
      title={
        design.port[zh ? 0 : 1] +
        " · " +
        design.ship[zh ? 0 : 1] +
        "\n" +
        m.source +
        " · " +
        m.name +
        " · " +
        speed(m) +
        " tok/s"
      }
      style={siteStyle(m, index)}
      onClick={choose}
    >
      <Portrait model={m} />
      <span className="city-call">
        <b>{title(m, zh)}</b> <strong>{speed(m)}</strong>
      </span>
    </button>
  );
}

type Props = {
  s: SpeedHudSnapshot | null;
  rows: Member[];
  stats: ReactNode;
  record: boolean;
  zh: boolean;
  reduced: boolean;
};
export function City({ s, rows, stats, record, zh, reduced }: Props) {
  const { district, page, pages, flip, selected, select } = useDistricts(rows);
  const { weather, change } = useSky();
  const sky = useDaylight();
  const [guide, openGuide] = useState<"atlas" | "ad" | null>(null);
  const [scenic, hide] = useState(false);
  const weatherLabel = weatherNames[weather][zh ? 0 : 1];
  const viewLabel = scenic ? (zh ? "显示地标" : "Show markers") : zh ? "纯景模式" : "Scenery";
  const tps = s?.totalTps ?? 0;
  const active = !!selected || snapshotActive(s);
  const share = selected && tps > 0 ? Math.min(100, (selected.tps / tps) * 100) : 0;
  return (
    <main
      className="live-scene live-city"
      data-scenic={scenic}
      {...drag}
      onKeyDown={(e) => {
        if (e.key === "Escape") hide(false);
      }}
    >
      <Panorama
        period={sky.period}
        district={district}
        weather={weather}
        tps={tps}
        record={record}
        selected={selected}
      >
        {!scenic &&
          district.map(
            (m, i) =>
              m && (
                <Lamp
                  key={m.id}
                  m={m}
                  index={i}
                  selected={selected === m}
                  choose={() => select(m.id)}
                  zh={zh}
                />
              ),
          )}
      </Panorama>
      <header {...drag} data-active={active}>
        {!scenic && (
          <section>
            <small>
              <i />
              {!IS_TAURI ? "DEMO" : active ? "LIVE" : "IDLE"}
            </small>
            <b>{zh ? "星环都市" : "Orbit City"}</b>
            <OrbitIcon />
          </section>
        )}
        <nav className="city-tools">
          <DaySwitch sky={sky} zh={zh} />
          {!scenic && (
            <button className="city-guide-toggle" onClick={() => openGuide("atlas")}>
              {zh ? "图鉴" : "Atlas"}
            </button>
          )}
          <button onClick={change} title={zh ? "切换天气" : "Change weather"} data-sky={weather}>
            <svg
              viewBox="0 0 24 24"
              stroke="currentColor"
              fill="none"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              {weather === "clear" ? (
                <path d="M20 14A9 9 0 0 1 10 3a9 9 0 1 0 10 11ZM17 2v6M14 5h6" />
              ) : weather === "rain" ? (
                <path d="M7 15C0 15 1 6 7 7Q11 -2 17 7C24 7 23 15 18 15H7ZM9 18l-1 3m6-3-1 3m6-3-1 3" />
              ) : (
                <path d="M12 2v20M3 7l18 10M3 17 21 7M9 4l3 3 3-3M9 20l3-3 3 3" />
              )}
            </svg>
            {weatherLabel}
          </button>
          <button
            onClick={() => hide(!scenic)}
            title={viewLabel}
            aria-label={viewLabel}
            aria-pressed={scenic}
            className="city-view"
          >
            <svg
              viewBox="0 0 24 24"
              stroke="currentColor"
              fill="none"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <path
                d={scenic ? "M3 8h5V3m8 0v5h5M3 16h5v5m8 0v-5h5" : "M3 8V3h5m8 0h5v5M3 16v5h5m8 0h5v-5"}
              />
            </svg>
          </button>
        </nav>
        {!scenic && (
          <div>
            <em>{s?.estimated ? "≈" : ""}</em>
            {s ? formatTpsCompact(tps) : "—"} <small>tok/s</small>
          </div>
        )}
      </header>
      {guide && (
        <HarborGuide
          initial={selected ? identity(selected) : "gpt"}
          expanded={guide === "ad"}
          close={() => openGuide(null)}
          zh={zh}
          period={sky.period}
        />
      )}
      {!scenic && (
        <>
          <section className="city-station" {...drag} style={selected ? paint(selected) : undefined}>
            {selected ? (
              <>
                <button
                  className="holo-screen"
                  onClick={() => openGuide("ad")}
                  disabled={identity(selected) === "neutral"}
                  title={zh ? "放大全息广告" : "Expand hologram"}
                >
                  <span className="holo-stripe">
                    ◆ ORBIT <i /> 0{district.indexOf(selected) + 1}
                  </span>
                  {!guide && (
                    <FeaturedArt
                      target={selected}
                      model={selected}
                      paused={reduced}
                      zh={zh}
                      cheer={record && selected.tps > 0 && selected === rows[0]}
                    />
                  )}
                  <strong>{cityDesigns[identity(selected)].port[zh ? 0 : 1]}</strong>
                  <i className="holo-scan" />
                </button>
                <div className="city-id" title={selected.source + " · " + selected.name}>
                  <div>
                    <strong>{title(selected, zh)}</strong>
                    <span>{actionLabel(selected.kind, zh)}</span>
                  </div>
                  <p>
                    {selected.source} · {selected.name}
                  </p>
                  <p className="city-ship-name">✦ {cityDesigns[identity(selected)].ship[zh ? 0 : 1]}</p>
                </div>
                <div className="city-readout">
                  <b>
                    {speed(selected)} <small>tok/s</small>
                  </b>
                  <p>
                    {zh ? "并发" : "Streams"} {selected.streams}　{zh ? "占比" : "Share"} {Math.round(share)}%
                  </p>
                  <i style={{ width: share + "%" }} />
                </div>
              </>
            ) : (
              <div className="city-empty">
                <OrbitIcon />
                <div>
                  <b>{active ? (zh ? "工作中" : "Working") : zh ? "城市待机中" : "City at rest"}</b>
                  <p>
                    {active
                      ? zh
                        ? "等待模型明细"
                        : "Waiting for model details"
                      : zh
                        ? "模型开始工作后，对应的地标会亮起"
                        : "Landmarks light up when models start working"}
                  </p>
                </div>
              </div>
            )}
            {pages > 1 && (
              <nav className="city-turn">
                <small>{zh ? "城区" : "District"}</small>
                <div>
                  <button onClick={() => flip(-1)} aria-label={zh ? "上一城区" : "Previous district"}>
                    ‹
                  </button>
                  <span>
                    {page + 1} / {pages}
                  </span>
                  <button onClick={() => flip(1)} aria-label={zh ? "下一城区" : "Next district"}>
                    ›
                  </button>
                </div>
              </nav>
            )}
          </section>
          <footer {...drag}>{stats}</footer>
        </>
      )}
    </main>
  );
}

export function Wallpaper() {
  const [s, set] = useState<SpeedHudSnapshot | null>(null);
  const { weather } = useSky();
  const { period } = useDaylight();
  const { district } = useDistricts(roster(s, VENDORS));
  useEffect(() => {
    let stop = false,
      timer = 0;
    async function tick() {
      if (!document.hidden) {
        const frame = await getSpeedHudSnapshot().catch(() => null);
        if (!stop) set(frame);
      }
      if (!stop) timer = window.setTimeout(tick, 2000);
    }
    void tick();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, []);
  return (
    <Panorama period={period} district={district} weather={weather} tps={s?.totalTps ?? 0} record={false} />
  );
}
