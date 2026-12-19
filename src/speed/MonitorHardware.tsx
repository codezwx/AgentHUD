import { useEffect, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { IS_TAURI } from "./preview";
import { seriesFor, type Reading } from "./monitorModel";
import { metricValue } from "./arenaModel";

type Hardware = {
  ts: number;
  cpu: number | null;
  ramTotal: number | null;
  ramUsed: number | null;
  gpu: number | null;
  gpuName: string | null;
  vramTotal: number | null;
  vramUsed: number | null;
};
const GiB = 1024 ** 3;
function demo(ts: number): Hardware {
  const t = ts / 1000;
  return {
    ts,
    cpu: 35 + 16 * Math.sin(t * 0.7) + 10 * Math.sin(2.1 * t),
    ramUsed: (17 + 1.2 * Math.sin(t * 0.35)) * GiB,
    ramTotal: 32 * GiB,
    gpu: 52 + 23 * Math.sin(t * 0.83) + 11 * Math.sin(t * 2.42),
    gpuName: "GPU · DEMO",
    vramUsed: (12 + 1.6 * Math.cos(0.61 * t)) * GiB,
    vramTotal: 24 * GiB,
  };
}

export function useHardware(visible: boolean, simulated: boolean) {
  const [history, set] = useState<Hardware[]>([]);
  useEffect(() => {
    if (!visible) return;
    let timer = 0,
      stopped = false;
    const sample = async () => {
      if (stopped) return;
      if (!document.hidden) {
        let next: Hardware;
        try {
          next = simulated ? demo(Date.now()) : await invoke<Hardware>("get_monitor_hardware");
        } catch {
          next = {
            ts: Date.now(),
            cpu: null,
            ramTotal: null,
            ramUsed: null,
            gpu: null,
            gpuName: null,
            vramTotal: null,
            vramUsed: null,
          };
        }
        if (stopped) return;
        set((prev) => {
          if (!prev.length && simulated)
            return Array.from({ length: 120 }, (_, i) => demo(next.ts - (119 - i) * 1000));
          return [...prev.filter((p) => p.ts > next.ts - 120000 && p.ts < next.ts).slice(-119), next];
        });
      }
      timer = window.setTimeout(sample, 1000);
    };
    if (IS_TAURI || simulated) void sample();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [visible, simulated]);
  return history;
}
function ratio(n?: number | null, total?: number | null) {
  return n != null && total && total > 0 ? Math.min(100, (100 * n) / total) : null;
}
function bytes(n?: number | null) {
  return n == null ? "—" : (n / GiB).toFixed(1);
}
const values = (p: Hardware) => [p.cpu, ratio(p.ramUsed, p.ramTotal), p.gpu, ratio(p.vramUsed, p.vramTotal)];
const accent = ["#77d8ff", "#c5a5ff", "#62f0be", "#ffbe7d"];
export function HardwarePanel({
  hardware,
  series,
  seconds,
  zh,
  simulated,
}: {
  hardware: Hardware[];
  series: Reading[];
  seconds: number;
  zh: boolean;
  simulated: boolean;
}) {
  const latest = hardware[hardware.length - 1];
  const [selected, select] = useState(0);
  const names = ["CPU", zh ? "内存" : "RAM", "GPU", zh ? "显存" : "VRAM"];
  const seen = latest ? hardware.filter((p) => latest.ts - p.ts < seconds * 1000) : [];
  const stats = latest ? values(latest) : [null, null, null, null];
  const timeline = seriesFor(series, "tps", seconds);
  const latestSpeed = series[series.length - 1];
  const end = Math.max(latestSpeed?.ts ?? 0, latest?.ts ?? 0);
  const x = (t: number) => 8 + 532 * (1 - (end - t) / (seconds * 1000));
  const y = (p: number) => 103 - 0.92 * p;
  const segments: number[][][] = [];
  let prev = 0;
  for (const point of seen) {
    const v = values(point)[selected];
    if (v == null) {
      prev = 0;
      continue;
    }
    if (point.ts - prev > 2500 || !prev) segments.push([]);
    segments[segments.length - 1].push([x(point.ts), y(v)]);
    prev = point.ts;
  }
  const empty = zh ? "暂无数据" : "Unavailable";
  return (
    <section className="hardware-view">
      <div className="machine-label">
        <b>{zh ? "本机硬件" : "Local hardware"}</b>
        <span>{latest?.gpuName ?? (simulated ? "DEMO" : zh ? "系统资源" : "System")}</span>
      </div>
      <div className="resource-grid">
        {stats.map((n, i) => {
          const memory = i === 1 || i === 3;
          const used = i === 1 ? latest?.ramUsed : latest?.vramUsed;
          const total = i === 1 ? latest?.ramTotal : latest?.vramTotal;
          return (
            <button
              key={i}
              aria-pressed={i === selected}
              onClick={() => select(i)}
              style={{ "--paint": accent[i] } as CSSProperties}
            >
              <svg viewBox="0 0 80 80" aria-hidden>
                <circle
                  cx="40"
                  cy="40"
                  r="33"
                  fill="none"
                  stroke="currentColor"
                  opacity=".15"
                  strokeWidth="7"
                />
                <circle
                  cx="40"
                  cy="40"
                  r="33"
                  fill="none"
                  stroke="currentColor"
                  transform="rotate(-90 40 40)"
                  pathLength="100"
                  strokeWidth="7"
                  strokeDasharray={(n ?? 0) + " 100"}
                />
                <text x="40" y="46" textAnchor="middle" fontSize="17" fontWeight="700" fill="currentColor">
                  {names[i]}
                </text>
              </svg>
              <span>
                <b>{n == null ? "—" : Math.round(n) + "%"}</b>
                <small>
                  {memory && (total || used)
                    ? bytes(used) + " / " + bytes(total) + " GiB"
                    : n == null
                      ? empty
                      : i === 2
                        ? zh
                          ? "GPU 使用率"
                          : "GPU utilization"
                        : zh
                          ? "CPU 使用率"
                          : "CPU utilization"}
                </small>
              </span>
            </button>
          );
        })}
      </div>
      <div className="resource-chart" style={{ "--paint": accent[selected] } as CSSProperties}>
        <div>
          <b>{names[selected]} · %</b>
          <span>{seconds}s</span>
          <em>
            {zh ? "总吞吐" : "Total"}　{metricValue(latestSpeed?.tps, latestSpeed?.estimated)} tok/s
          </em>
        </div>
        <svg viewBox="0 0 600 120">
          {[0, 0.5, 1].map((f) => (
            <g key={f}>
              <path d={"M8 " + y(f * 100) + "H540"} stroke="#91a9c85a" strokeDasharray="4 6" />
              <text x="8" y={y(f * 100) + 5} fill="var(--paint)">
                {100 * f}
              </text>
              <text x="597" textAnchor="end" y={y(f * 100) + 5} fill="#ffcb76">
                {metricValue(f * timeline.ceiling)}
              </text>
            </g>
          ))}
          <svg x="46" y="0" width="492" height="120" viewBox="8 0 532 120" preserveAspectRatio="none">
            {timeline.segments.map((seg, i) => (
              <polyline
                key={i}
                points={seg.map((p) => [x(p.ts), y((p.v * 100) / timeline.ceiling)]).join(" ")}
                fill="none"
                stroke="#ffcb76"
                strokeWidth="2"
                strokeDasharray="5 4"
              />
            ))}
            {segments.map((line, i) => (
              <g key={i}>
                <polyline
                  points={line.join(" ")}
                  stroke="var(--paint)"
                  strokeWidth="3"
                  strokeLinejoin="round"
                  fill="none"
                />
                <circle
                  cx={line[line.length - 1][0]}
                  cy={line[line.length - 1][1]}
                  r="3"
                  fill="var(--paint)"
                />
              </g>
            ))}
          </svg>
        </svg>
      </div>
      <small>
        {simulated
          ? zh
            ? "模拟硬件数据"
            : "Simulated hardware"
          : zh
            ? "本机占用 · 仅此页采集 · 不参与设备同步"
            : "Local usage only · Never synced"}
      </small>
    </section>
  );
}
