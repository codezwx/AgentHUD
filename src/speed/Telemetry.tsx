import { useState, type CSSProperties, type ReactNode } from "react";
import { formatCountdown, formatMoney, formatSeconds, formatTokens, formatTpsCompact } from "./format";
import { seriesFor, type Reading } from "./monitorModel";
import type { SpeedHudSnapshot } from "./types";
import "./monitor.css";

const glyphs = [
  "M4 4h16v12H9l-5 4zM8 8h8M8 12h5",
  "M3 12h4l3-9 4 18 3-9h4",
  "M13 2L4 14h7l-1 8 10-13h-8z",
  "M12 2l10 6-10 6L2 8zM2 12l10 6 10-6M2 16l10 6 10-6",
  "M12 2v20M17 7Q16 5 12 5C5 5 5 12 12 12S19 19 12 19Q8 19 6 16",
  "M12 7v5l4 2M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9",
];
function MetricGlyph({ id }: { id: number }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d={glyphs[id]} />
    </svg>
  );
}

export function Monitor({
  s,
  zh,
  series,
  stats,
  simulated = false,
}: {
  s: SpeedHudSnapshot | null;
  zh: boolean;
  series: Reading[];
  stats: ReactNode;
  simulated?: boolean;
}) {
  const [seconds, range] = useState(30);
  const [latency, toggle] = useState(false);
  const active = !!s && (s.activeSessions > 0 || s.totalTps > 0 || s.activeStreams > 0);
  const next = s?.quota?.agents
    .flatMap((a) => a.quotas.map((q) => ({ ...q, source: a.source })))
    .filter((q) => q.resetAt && q.resetAt > s.ts)
    .sort((a, b) => a.resetAt! - b.resetAt!)[0];
  const tiles = [
    [zh ? "活跃会话" : "Sessions", s?.activeSessions ?? "–"],
    [zh ? "并发流" : "Streams", s?.activeStreams ?? "–"],
    [zh ? "平均首字" : "Avg. TTFT", formatSeconds(s?.performance.ttftAvgMs)],
    [zh ? "今日 Token" : "Today", formatTokens(s?.today?.tokens)],
    [
      zh ? "输出估价 / 秒" : "Est. output / s",
      s?.outputUsdPerSec != null ? "≈" + formatMoney(s.outputUsdPerSec, "USD") : "–",
    ],
    [
      next ? next.source + " · " + (zh ? next.labelZh : next.labelEn) : zh ? "下次重置" : "Next reset",
      next && s ? formatCountdown(next.resetAt, s.ts) : "–",
    ],
  ];
  const [order, sort] = useState<number[]>(() => {
    try {
      const ids = JSON.parse(localStorage.getItem("speed-tile-order") ?? "null");
      if (Array.isArray(ids) && ids.length === 6 && [0, 1, 2, 3, 4, 5].every((id) => ids.includes(id)))
        return ids;
    } catch {}
    return [0, 1, 2, 3, 4, 5];
  });
  const [picked, pick] = useState<number | null>(null);

  return (
    <main className="live-scene live-monitor" data-tauri-drag-region="">
      <header data-active={active} data-tauri-drag-region="">
        <section>
          <small>
            <i />
            {simulated ? "DEMO" : active ? "LIVE" : "IDLE"}
          </small>
          <b>{zh ? "性能监控" : "Performance"}</b>
        </section>
        <nav>
          <span>
            {zh ? "速度窗口" : "Speed window"} · {(s?.windowMs ?? 3000) / 1000}s
          </span>
          {[30, 120].map((n) => (
            <button key={n} aria-pressed={seconds === n} onClick={() => range(n)}>
              {n}s
            </button>
          ))}
        </nav>
      </header>
      <div className="metrics">
        <Scope
          key={seconds + String(latency)}
          series={series}
          seconds={seconds}
          zh={zh}
          latency={latency}
          toggle={toggle}
        />
        <section>
          {order.map((id, i) => (
            <button
              key={id}
              style={
                {
                  "--signal": ["#ad9cff", "#55efcd", "#ffc37a", "#73bcff", "#ffa4d6", "#62e5fa"][id],
                } as CSSProperties
              }
              title={tiles[id][0] + " · " + (zh ? "依次点击两个指标交换位置" : "Select two tiles to swap")}
              aria-pressed={picked === i}
              onClick={() => {
                if (picked == null) {
                  pick(i);
                  return;
                }
                const copy = order.slice();
                [copy[picked], copy[i]] = [copy[i], copy[picked]];
                sort(copy);
                pick(null);
                try {
                  localStorage.setItem("speed-tile-order", JSON.stringify(copy));
                } catch {}
              }}
            >
              <span>
                <MetricGlyph id={id} />
                <span>{tiles[id][0]}</span>
              </span>
              <strong>{tiles[id][1]}</strong>
              {id < 3 && <Spark series={series} seconds={seconds} id={id} />}
            </button>
          ))}
        </section>
      </div>
      <footer data-tauri-drag-region="">{stats}</footer>
    </main>
  );
}

type WindowProps = { series: Reading[]; seconds: number };
function Spark({ series, seconds, id }: WindowProps & { id: number }) {
  const { segments, max } = seriesFor(series, (["sessions", "streams", "ttft"] as const)[id], seconds);
  if (max === null) return null;
  return (
    <svg className="signal-spark" aria-hidden="true" viewBox="0 0 70 32">
      {segments.map((seg, i) => {
        const xy = seg.map((p) => [2 + p.x * 65, 28 - (p.v * 23) / (max || 1)]);
        const [x, y] = xy[xy.length - 1];
        return (
          <g key={i}>
            <path d={"M" + xy.join(" ") + "V32H" + xy[0][0] + "Z"} opacity=".1" fill="currentColor" />
            <polyline
              points={xy.join(" ")}
              stroke="currentColor"
              strokeWidth="2"
              strokeLinejoin="round"
              fill="none"
            />
            <circle cx={x} cy={y} r="2.5" fill="currentColor" />
          </g>
        );
      })}
    </svg>
  );
}
function Scope({
  series,
  seconds,
  zh,
  latency,
  toggle,
}: WindowProps & { zh: boolean; latency: boolean; toggle: (v: boolean) => void }) {
  const [cursor, move] = useState<number | null>(null);
  const { segments, ceiling, avg, max, count, estimated } = seriesFor(
    series,
    latency ? "ttft" : "tps",
    seconds,
  );
  const last = series[series.length - 1];
  const current = latency ? last?.ttft : last?.tps;
  const points = segments.flat();
  const index =
    cursor === null
      ? -1
      : points.reduce(
          (best, p, i) => (Math.abs(p.x - cursor) < Math.abs(points[best].x - cursor) ? i : best),
          0,
        );
  const focus = points[index];
  const unit = latency ? "ms" : "tok/s";
  const label = latency ? (zh ? "平均首字" : "Avg. TTFT") : zh ? "吞吐速度" : "Speed";
  const show = (v: number | null | undefined, approx = false) =>
    v == null ? "—" : (approx ? "≈" : "") + formatTpsCompact(v);
  const value = show(current, !latency && last?.estimated);
  const x = (n: number) => 10 + 286 * n;
  const y = (v: number) => 111 - (v * 97) / ceiling;
  return (
    <div className="instruments" data-delay={latency}>
      <Dial value={value} ceiling={ceiling} fraction={(current ?? 0) / ceiling} unit={unit} />
      <div className="scope-panel">
        <div className="scope-tabs">
          {[false, true].map((delay) => (
            <button key={String(delay)} aria-pressed={latency === delay} onClick={() => toggle(delay)}>
              {delay ? (zh ? "平均首字" : "Avg. TTFT") : zh ? "吞吐速度" : "Speed"}
            </button>
          ))}
          <span>
            {count} {zh ? "个样本" : count === 1 ? "sample" : "samples"}
          </span>
        </div>
        <svg
          className="scope"
          viewBox="0 0 354 126"
          tabIndex={count ? 0 : -1}
          role="slider"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={Math.max(0, count - 1)}
          aria-valuenow={focus ? index : Math.max(0, count - 1)}
          aria-valuetext={
            focus
              ? show(focus.v, focus.estimated) + " " + unit + " · " + new Date(focus.ts).toLocaleTimeString()
              : value + " " + unit
          }
          onPointerMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            move(Math.max(0, Math.min(1, (((e.clientX - r.left) / r.width) * 354 - 10) / 286)));
          }}
          onPointerLeave={() => move(null)}
          onBlur={() => move(null)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              move(null);
              return;
            }
            if (!count || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
            e.preventDefault();
            const next =
              e.key === "Home"
                ? 0
                : e.key === "End"
                  ? count - 1
                  : (focus ? index : count - 1) + (e.key === "ArrowLeft" ? -1 : 1);
            move(points[Math.max(0, Math.min(count - 1, next))].x);
          }}
        >
          <defs>
            <linearGradient id="trace" gradientUnits="userSpaceOnUse" x1="10" x2="296">
              <stop stopColor="#9588ff" />
              <stop offset=".53" stopColor={latency ? "#ff95c9" : "#43bdff"} />
              <stop offset="1" stopColor="currentColor" />
            </linearGradient>
            <linearGradient
              id="trace-fill"
              x2="0"
              y2="1"
              gradientUnits="userSpaceOnUse"
              gradientTransform="translate(0 12) scale(1 100)"
            >
              <stop stopColor="currentColor" stopOpacity=".38" />
              <stop offset="1" stopColor="currentColor" stopOpacity=".02" />
            </linearGradient>
          </defs>
          {[0, 0.25, 0.5, 0.75, 1].map((k) => (
            <g key={k}>
              <path
                d={`M10 ${y(k * ceiling)}H296 M${x(k)} 14V111`}
                stroke="#b1e0ff2b"
                strokeDasharray={k === 0 || k === 1 ? "" : "3 4"}
              />
              {k % 0.5 === 0 && (
                <text x="350" y={y(k * ceiling) + 5} textAnchor="end">
                  {show(k * ceiling)}
                </text>
              )}
            </g>
          ))}
          {segments.map((seg, i) => {
            const coords = seg.map((p) => [x(p.x), y(p.v)]);
            const [cx, cy] = coords[coords.length - 1];
            return (
              <g key={i}>
                <path d={"M" + coords.join(" ") + "V111H" + coords[0][0] + "Z"} fill="url(#trace-fill)" />
                <polyline
                  points={coords.join(" ")}
                  fill="none"
                  stroke="url(#trace)"
                  strokeWidth="3"
                  strokeLinejoin="round"
                />
                {seg[seg.length - 1].ts === last?.ts && (
                  <circle className="scope-halo" cx={cx} cy={cy} r="10" fill="currentColor" opacity=".22" />
                )}
                <circle cx={cx} cy={cy} r="4.5" stroke="white" strokeWidth="2" fill="currentColor" />
              </g>
            );
          })}
          {focus && (
            <g>
              <path d={`M${x(focus.x)} 10V116`} stroke="#ffffffab" strokeDasharray="3 3" />
              <circle cx={x(focus.x)} cy={y(focus.v)} r="6" fill="#0a1325" stroke="white" strokeWidth="2" />
            </g>
          )}
          {!count && (
            <text x="153" y="62" textAnchor="middle">
              {zh ? "等待采样" : "Waiting for samples"}
            </text>
          )}
        </svg>
        <div className="scope-meta">
          {focus ? (
            <>
              <span>{new Date(focus.ts).toTimeString().slice(0, 8)}</span>
              <b>
                {show(focus.v, focus.estimated)} {unit}
              </b>
            </>
          ) : (
            <>
              <span>−{seconds}s</span>
              <span>
                {zh ? "均值" : "Avg"} <b>{show(avg, estimated)}</b>
              </span>
              <span>
                {zh ? "峰值" : "Peak"} <b>{show(max, estimated)}</b>
              </span>
              <span>{zh ? "现在" : "Now"}</span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
function Dial({
  fraction,
  value,
  unit,
  ceiling,
}: {
  fraction: number;
  value: string;
  unit: string;
  ceiling: number;
}) {
  const arc = "M36.6 170.9 A93 93 0 1 1 183.4 170.9";
  return (
    <svg viewBox="0 0 220 216" className="speed-dial" role="img" aria-label={value + " " + unit}>
      <defs>
        <linearGradient id="dial-sweep" x1="0" y1=".45" x2="1" y2=".45">
          <stop stopColor="#a295ff" />
          <stop offset=".53" stopColor={unit === "ms" ? "#ff8cc2" : "#51caff"} />
          <stop offset="1" stopColor="currentColor" />
        </linearGradient>
        <radialGradient id="dial-core">
          <stop stopColor="#111e38" />
          <stop offset=".8" stopColor="#0b162d" />
          <stop offset="1" stopColor="#1c3551" />
        </radialGradient>
      </defs>
      <circle cx="110" cy="114" r="74" fill="url(#dial-core)" stroke="#badaff35" />
      <path d={arc} fill="none" stroke="#283951" strokeWidth="9" strokeLinecap="round" />
      <path
        className="dial-sweep"
        d={arc}
        fill="none"
        stroke="url(#dial-sweep)"
        strokeWidth="9"
        strokeLinecap="round"
        pathLength="1"
        strokeDasharray={fraction + " 1"}
      />
      {Array.from({ length: 61 }, (_, i) => (
        <path
          key={i}
          transform={"rotate(" + (-218 + (i * 256) / 60) + " 110 114)"}
          d={i % 5 === 0 ? "M188 114h7 M210 114h4" : "M191 114h4"}
          stroke={i / 60 <= fraction ? "#cbfaff" : "#486585"}
          strokeWidth={i % 5 === 0 ? 2 : 1}
        />
      ))}
      <g className="dial-pointer" style={{ transform: "rotate(" + (-218 + 256 * fraction) + "deg)" }}>
        <circle r="9" cx="203" cy="114" fill="currentColor" opacity=".3" />
        <circle r="4.5" cx="203" cy="114" fill="white" />
      </g>
      <g textAnchor="middle" fill="#a8bdd9" fontWeight="600" fontSize="14">
        <text x="110" y="92" letterSpacing="2" fill="currentColor">
          {unit.toUpperCase()}
        </text>
        <text
          x="110"
          y="137"
          fill="#f6fcff"
          fontSize={Math.min(43, 208 / value.length)}
          fontWeight="750"
          letterSpacing="-1"
        >
          {value}
        </text>
        <path d="M94 155H126" stroke="currentColor" strokeWidth="3" />
        <text x="36" y="198">
          0
        </text>
        <text x="185" y="198">
          {formatTpsCompact(ceiling)}
        </text>
      </g>
    </svg>
  );
}
