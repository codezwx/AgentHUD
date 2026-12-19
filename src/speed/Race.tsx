import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { raceRows, type Member } from "./roster";
import { demoRace, passes, raceSpeed, startingGrid, type Driver } from "./raceModel";
import { RaceCar, Pilot, Garage } from "./RaceCar";
import { teams, type TeamId } from "./teams";
import type { SpeedHudSnapshot } from "./types";
import "./race.css";

const drag = { "data-tauri-drag-region": "" };
const rate = (r: Pick<Driver, "estimated" | "tps">) => (r.estimated ? "≈" : "") + raceSpeed(r.tps);
const source = (r: Driver, zh: boolean) =>
  "source" in r ? r.source : r.local ? (zh ? "本机" : "Local") : zh ? "远程" : "Remote";
function gap(r: Driver) {
  return (r.gapEstimated ? "≈" : "") + "−" + raceSpeed(r.gap);
}
function livery(row: Driver) {
  return {
    "--paint": row.paint,
    "--position": row.position,
    "--slot": row.slot,
    "--pace": 1.15 - (0.96 * row.tps) / (row.tps + 62) + "s",
  } as CSSProperties;
}

function Engine({ row }: { row: Driver }) {
  return (
    <span className="race-engine" aria-hidden>
      <i className="race-exhaust" />
      <i className="race-burn" />
      <RaceCar team={row.team} />
      <i className="race-sparks" />
    </span>
  );
}
function Track({ row }: { row: Driver }) {
  return (
    <span className="race-track" aria-hidden style={livery(row)}>
      <i className="race-tarmac" />
      <i className="race-markers" />
      <Engine row={row} />
    </span>
  );
}

function Lane({
  row,
  zh,
  passing,
  selected,
  onPick,
}: {
  row: Driver;
  zh: boolean;
  passing: boolean;
  selected: boolean;
  onPick: () => void;
}) {
  const label = row.gap ? gap(row) : row.tied ? (zh ? "并列" : "TIED") : zh ? "领跑" : "LEADER";
  const title = row.name + " · " + source(row, zh) + " · " + rate(row) + " tok/s";
  return (
    <button
      type="button"
      className="race-lane"
      data-first={row.rank === 1}
      data-pass={passing}
      aria-pressed={selected}
      style={livery(row)}
      onClick={onPick}
      title={title + " · " + (selected ? (zh ? "取消跟车" : "Release camera") : zh ? "跟车" : "Follow")}
    >
      <b className="race-place">{String(row.rank).padStart(2, "0")}</b>
      {row.team && <Pilot team={row.team} />}
      <span className="race-driver">
        <b>{row.name}</b>
        <small>
          {passing ? (zh ? "超车" : "PASS") : selected ? (zh ? "跟车中" : "CAM") : source(row, zh)}
        </small>
      </span>
      <Track row={row} />
      <span className="race-rate" data-long={rate(row).length > 6}>
        <strong>{rate(row)}</strong>
        <small>{label}</small>
      </span>
    </button>
  );
}

function Solo({ driver, ts, zh, windowSec }: { driver: Driver; ts: number; zh: boolean; windowSec: number }) {
  const [trace, update] = useState<{ time: number; tps: number; estimated: boolean }[]>([]);
  const { tps, estimated } = driver;
  useEffect(() => {
    update((old) => [
      ...old.filter((p) => p.time < ts && ts - p.time < 30000).slice(-119),
      { time: ts, tps, estimated },
    ]);
  }, [ts, tps, estimated]);
  const peak = trace.reduce<Pick<Driver, "tps" | "estimated">>(
    (best, p) => (p.tps > best.tps ? p : best),
    driver,
  );
  const end = trace[trace.length - 1]?.time ?? ts;
  const range = Math.max(5000, end - (trace[0]?.time ?? ts));
  const points = trace.map((p) => [584 - ((end - p.time) * 578) / range, 68 - (60 * p.tps) / peak.tps]);
  const last = points[points.length - 1];
  return (
    <>
      <div className="race-legend">
        <b>
          {zh ? "单车测速" : "Solo run"} <span>{source(driver, zh)}</span>
        </b>
        {"streams" in driver && (
          <span>
            {zh ? "并发流" : "Streams"} <strong>{driver.streams}</strong>
          </span>
        )}
        <span>{windowSec}s · tok/s</span>
      </div>
      <Track row={driver} />
      <section className="race-solo" style={livery(driver)}>
        <div>
          <b>
            {zh ? "输出速度" : "Throughput"} · {Math.ceil(range / 1000)}s
          </b>
          <span>
            {zh ? "峰值" : "Peak"}　{rate(peak)} tok/s
          </span>
        </div>
        {last && (
          <svg viewBox="0 0 590 75" aria-hidden="true">
            <defs>
              <linearGradient id="solo-fill" x2="0" y2="1">
                <stop stopColor="currentColor" stopOpacity=".46" />
                <stop offset="1" stopColor="currentColor" stopOpacity=".02" />
              </linearGradient>
            </defs>
            {points.length > 1 && (
              <>
                <path d={"M" + points[0][0] + " 70L" + points.join(" ") + "V70Z"} fill="url(#solo-fill)" />
                <polyline
                  points={points.join(" ")}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3"
                  strokeLinejoin="round"
                />
              </>
            )}
            <circle cx={last[0]} cy={last[1]} r="5" fill="white" stroke="currentColor" strokeWidth="3" />
          </svg>
        )}
      </section>
    </>
  );
}

// A timing gap or a change of field breaks continuity. Keep a pass briefly
// on screen across subsequent samples without carrying it into a new race.
function usePasses(grid: Driver[], ts: number, field: string) {
  const previous = useRef<{ ts: number; grid: Driver[]; field: string } | undefined>(undefined);
  const [events, set] = useState<Record<string, number>>({});
  useEffect(() => {
    const last = previous.current;
    if (last?.ts === ts && field === last.field) return;
    previous.current = { ts, grid, field };
    if (!last || last.field !== field || ts < last.ts || ts - last.ts > 3000 || grid.length < 2) {
      set((old) => (Object.keys(old).length ? {} : old));
      return;
    }
    const moved = passes(last.grid, grid);
    if (
      moved.length ||
      Object.keys(events).some((id) => events[id] <= ts || !grid.some((r) => r.id === id))
    ) {
      set(
        Object.fromEntries(
          grid
            .map((r) => [r.id, moved.includes(r.id) ? ts + 1300 : events[r.id]] as const)
            .filter(([, end]) => end > ts),
        ),
      );
    }
  }, [grid, ts, field, events]);
  return events;
}

export function Race({
  s,
  rows,
  zh,
  active,
  stats,
  simulated = false,
}: {
  s: SpeedHudSnapshot | null;
  rows: Member[];
  zh: boolean;
  active: boolean;
  stats: ReactNode;
  simulated?: boolean;
}) {
  const [byDevice, setDevices] = useState(false);
  const [garage, openGarage] = useState<TeamId | null>(null);
  const [sample, start] = useState<number | null>(null);
  const [camera, follow] = useState<{ field: string; id: string } | null>(null);
  const available = !!s?.network?.devices.some((d) => d.included);
  const devices = available && byDevice;
  const live = raceRows(s, rows, devices);
  const canDemo =
    !!s &&
    !active &&
    !live.length &&
    !rows.length &&
    !s.network?.devices.some((d) => d.included && d.tps > 0);
  const demo = canDemo && sample !== null;
  useEffect(() => {
    if (!canDemo) start(null);
  }, [canDemo]);
  const ts = s?.ts ?? 0;
  const entries = demo ? demoRace((ts - sample) / 1000) : live;
  const grid = startingGrid(entries);
  const [first, second] = grid;
  const field = demo ? "demo" : devices ? "devices" : "models";
  const tracked = second && camera?.field === field ? grid.find((r) => r.id === camera.id) : undefined;
  useEffect(() => {
    if (camera && !tracked) follow(null);
  }, [camera, tracked]);
  // A rank change can move the focused button in the DOM and drop its focus.
  useEffect(() => {
    if (!camera || garage) return;
    const release = (event: KeyboardEvent) => {
      if (event.key === "Escape") follow(null);
    };
    // Capture before the garage closes so its Escape never reaches a newly installed listener.
    window.addEventListener("keydown", release, true);
    return () => window.removeEventListener("keydown", release, true);
  }, [camera, garage]);
  const shown = tracked ?? first;
  const events = usePasses(grid, ts, field);
  const overtaking = shown && events[shown.id] > ts;
  const total = demo ? entries.reduce((sum, e) => sum + e.tps, 0) : (s?.totalTps ?? 0);
  const windowSec = (s?.windowMs ?? 3000) / 1000;
  const badge = !second ? "SOLO" : shown?.tied ? (zh ? "并列" : "TIE") : "P" + shown?.rank;
  const margin = shown?.gap
    ? gap(shown)
    : second && !first.tied
      ? (zh ? "领先 " : "Lead ") + (second.gapEstimated ? "≈" : "") + raceSpeed(second.gap)
      : "";
  return (
    <main className="live-scene live-race" data-count={grid.length} {...drag}>
      <header
        {...drag}
        lang={zh ? "zh" : "en"}
        data-active={active || demo}
        data-team={shown?.team ?? undefined}
        data-pass={!!overtaking}
        style={shown ? livery(shown) : undefined}
      >
        {shown && (
          <div className="race-hero" key={field + shown.id}>
            <i className="race-horizon" />
            <i className="race-asphalt" />
            {shown.team && <Pilot team={shown.team} />}
            <Engine row={shown} />
          </div>
        )}
        <section>
          <b>{devices && !demo ? (zh ? "设备竞速" : "Device race") : zh ? "模型竞速" : "Model race"}</b>
          <small>
            <i />
            {demo || simulated ? "DEMO" : active ? "LIVE" : "IDLE"}
          </small>
        </section>
        <div className="race-controls">
          <button className="garage-open" onClick={() => openGarage(shown?.team ?? "gpt")}>
            {zh ? "车库" : "Garage"}
          </button>
          {demo ? (
            <button onClick={() => start(null)}>{zh ? "退出预览" : "End preview"}</button>
          ) : (
            available && (
              <button onClick={() => setDevices(!devices)}>
                ⇄ {devices ? (zh ? "模型" : "Models") : zh ? "设备" : "Devices"}
              </button>
            )
          )}
        </div>
        {shown && (
          <div className="race-headline" data-long={rate(shown).length > 5}>
            <strong key={shown.id} title={shown.name}>
              <span>{badge}</span>
              {shown.name}
            </strong>
            <div>
              {rate(shown)} <small>tok/s</small>
            </div>
            <em>
              {overtaking
                ? shown.rank === 1
                  ? zh
                    ? "抢下领跑"
                    : "TOOK THE LEAD"
                  : zh
                    ? "完成超车"
                    : "OVERTAKE"
                : shown.team
                  ? teams[shown.team].name[zh ? 0 : 1]
                  : source(shown, zh)}
              {margin && <span>{margin} tok/s</span>}
            </em>
          </div>
        )}
      </header>
      {first ? (
        <section className="race-board">
          {!second ? (
            <Solo key={field + first.id} driver={first} ts={ts} zh={zh} windowSec={windowSec} />
          ) : (
            <>
              <div className="race-legend">
                <b>
                  {zh ? "实时排名" : "Standings"}{" "}
                  <span>
                    {entries.length > 6
                      ? "TOP 6 / " + entries.length
                      : entries.length + (zh ? " 辆" : " cars")}
                  </span>
                </b>
                {tracked ? (
                  <button className="race-unpin" onClick={() => follow(null)}>
                    {zh ? "返回领跑" : "Follow lead"} ×
                  </button>
                ) : (
                  <span className="race-hint">{zh ? "点车道跟车" : "Select a lane"}</span>
                )}
                <span>
                  {zh ? "总速" : "Total"}{" "}
                  <strong>{rate({ tps: total, estimated: !demo && !!s?.estimated })}</strong> tok/s
                </span>
                <span>{windowSec}s</span>
              </div>
              <div className="race-grid" style={{ "--lanes": grid.length } as CSSProperties}>
                {grid.map((row) => (
                  <Lane
                    key={field + row.id}
                    row={row}
                    zh={zh}
                    passing={events[row.id] > ts}
                    selected={tracked?.id === row.id}
                    onPick={() => follow(tracked?.id === row.id ? null : { field, id: row.id })}
                  />
                ))}
              </div>
            </>
          )}
        </section>
      ) : (
        <section className="race-idle">
          <div aria-hidden="true">
            {[0, 1, 2, 3, 4].map((i) => (
              <i key={i} />
            ))}
          </div>
          <b>{active ? (zh ? "等待输出速度" : "Waiting for output") : zh ? "等待发车" : "On the grid"}</b>
          {canDemo && <button onClick={() => start(ts)}>{zh ? "预览竞速" : "Preview race"}　»</button>}
        </section>
      )}
      <footer {...drag}>
        {demo ? (
          <span>{zh ? "模拟竞速 · 有任务时自动退出" : "Preview · Live work resumes automatically"}</span>
        ) : (
          stats
        )}
      </footer>
      {garage && <Garage initial={garage} zh={zh} close={() => openGarage(null)} />}
    </main>
  );
}
