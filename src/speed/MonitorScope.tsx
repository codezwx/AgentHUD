import { memo, useMemo, useId, useState, type CSSProperties } from "react";
import { formatTpsCompact } from "./format";
import { nearestPoint, seriesFor, type Reading, type Signal, type Trace } from "./monitorModel";

const channels = {
  tps: ["吞吐", "Speed", "#52ffdb", "#36abff"],
  ttft: ["首字", "TTFT", "#ffcf74", "#ff747f"],
  sessions: ["会话", "Sessions", "#d2b1ff", "#906aff"],
  streams: ["并发", "Streams", "#79dcff", "#507dff"],
};
const show = (n: number | undefined | null, estimated = false) =>
  n == null ? "—" : (estimated ? "≈" : "") + formatTpsCompact(n);
const clock = (t: number) => new Date(t).toTimeString().slice(0, 8);
const marks = Array.from({ length: 73 }, (_, i) => i);
const rotate = (i: number) => "rotate(" + (-218 + (i * 256) / 72) + " 112 106)";
const rim = "M41.08 161.41 A90 90 0 1 1 182.92 161.41";
const Dial = memo(function Dial({
  value,
  unit,
  label,
  fraction,
  ceiling,
}: {
  value: string;
  unit: string;
  label: string;
  fraction: number;
  ceiling: number;
}) {
  const id = useId().replace(/:/g, "");
  return (
    <svg
      className="speed-dial"
      viewBox="0 0 224 206"
      role="img"
      aria-label={label + " " + value + " " + unit}
    >
      <defs>
        <linearGradient id={id + "arc"} x2="1" y2="0">
          <stop stopColor="#726dff" />
          <stop offset=".48" stopColor="var(--ray)" />
          <stop offset="1" stopColor="var(--signal)" />
        </linearGradient>
        <radialGradient id={id + "face"} cx=".5" cy=".62" r=".64">
          <stop stopColor="#060e1c" />
          <stop offset=".73" stopColor="#0c1a30" />
          <stop offset=".98" stopColor="var(--ray)" stopOpacity=".26" />
        </radialGradient>
      </defs>
      <circle cx="112" cy="106" r="103" stroke="var(--ray)" strokeOpacity=".24" fill="#071122" />
      <circle
        cx="112"
        cy="106"
        r="75"
        fill={"url(#" + id + "face)"}
        stroke="var(--ray)"
        strokeOpacity=".45"
      />
      <circle
        cx="112"
        cy="106"
        r="70"
        stroke="var(--ray)"
        strokeOpacity=".23"
        strokeDasharray="1 4"
        fill="none"
      />
      <path d={rim} stroke="#203149" strokeWidth="12" fill="none" />
      <path
        className="dial-sweep"
        d={rim}
        pathLength="1"
        strokeDasharray={fraction + " 1"}
        stroke={"url(#" + id + "arc)"}
        strokeWidth="12"
        fill="none"
      />
      {marks.map((i) => (
        <g key={i} transform={rotate(i)}>
          <path d="M196 106h12" stroke="#061429" strokeWidth="1.6" />
          <path
            d={i % 6 === 0 ? "M188 106h6 M210 106h4" : "M191 106h2"}
            stroke={i / 72 <= fraction && fraction > 0 ? "#e2fafe" : "#4b6885"}
            strokeWidth={i % 6 === 0 ? 1.8 : 1}
          />
        </g>
      ))}
      <g className="dial-pointer" style={{ transform: "rotate(" + (-218 + 256 * fraction) + "deg)" }}>
        <path d="M185 106L210 102V110Z" fill="#fff" />
      </g>
      <g textAnchor="middle">
        <text x="112" y="78" fontWeight="600" fill="var(--signal)" fontSize="15">
          {label}
        </text>
        <text x="112" y="125" className="dial-reading" fontSize={Math.min(49, 218 / value.length)}>
          {value}
        </text>
        <text x="112" y="148" fontSize="14" letterSpacing="1.6" fill="#c6d9ee">
          {unit}
        </text>
        <text x="41" y="184" fontSize="14" fill="#9bb1c8">
          0
        </text>
        <text x="181" y="184" fontSize="14" fill="#9bb1c8">
          {formatTpsCompact(ceiling)}
        </text>
      </g>
      <path d="M85 189L94 195H130L139 189" fill="none" stroke="var(--ray)" strokeWidth="2" />
      <path d="M103 189H121" stroke="var(--signal)" strokeWidth="3" />
    </svg>
  );
});

const px = (fraction: number) => 6 + 296 * fraction;
const py = (value: number, ceiling: number) => 102 - (90 * value) / ceiling;
const Plot = memo(function Plot({
  trace,
  seconds,
  zh,
  reference,
}: {
  trace: Trace;
  seconds: number;
  zh: boolean;
  reference: Trace | null;
}) {
  const id = useId().replace(/:/g, "");
  const { segments, ceiling, avg, max, count } = trace;
  const peak = segments.flat().find((p) => p.v === max);
  const y = (v: number) => py(v, ceiling);
  return (
    <>
      <defs>
        <linearGradient id={id + "line"}>
          <stop stopColor="#9188ff" />
          <stop offset=".5" stopColor="var(--ray)" />
          <stop offset="1" stopColor="var(--signal)" />
        </linearGradient>
        <linearGradient id={id + "mist"} x1="0" x2="0" y1="0" y2="105" gradientUnits="userSpaceOnUse">
          <stop stopColor="var(--signal)" stopOpacity=".42" />
          <stop offset="1" stopColor="var(--ray)" stopOpacity=".015" />
        </linearGradient>
      </defs>
      {[0, 0.25, 0.5, 0.75, 1].map((t) => (
        <g key={t}>
          <path
            d={"M6 " + y(t * ceiling) + "H302M" + px(t) + " 12V102"}
            stroke="#a4ceff31"
            strokeDasharray={t === 0 || t === 1 ? "" : "3 5"}
          />
          {t % 0.5 === 0 && (
            <text x="354" y={y(t * ceiling) + 4} textAnchor="end">
              {formatTpsCompact(t * ceiling)}
            </text>
          )}
        </g>
      ))}
      {avg != null && (
        <path d={"M6 " + y(avg) + "H302"} stroke="var(--signal)" strokeOpacity=".55" strokeDasharray="5 5" />
      )}
      {reference?.segments.map((seg, i) => (
        <polyline
          className="global-trace"
          key={"ref" + i}
          fill="none"
          stroke="#ffba76"
          strokeWidth="2"
          strokeDasharray="5 4"
          points={seg.map((p) => [px(p.x), y(p.v)]).join(" ")}
        />
      ))}
      {segments.map((segment, i) => {
        const coords = segment.map((p) => [px(p.x), y(p.v)]);
        const [cx, cy] = coords[coords.length - 1];
        return (
          <g key={i}>
            <path d={"M" + coords.join(" ") + "V102H" + coords[0][0] + "Z"} fill={"url(#" + id + "mist)"} />
            <path
              d={coords.map(([a, b]) => "M" + a + " 102V" + b).join("")}
              stroke="var(--signal)"
              strokeOpacity=".13"
              strokeWidth={seconds === 30 ? 3 : 1}
            />
            <polyline
              points={coords.join(" ")}
              fill="none"
              stroke={"url(#" + id + "line)"}
              strokeWidth="2.6"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            {cx === 302 && (
              <circle className="scope-halo" cx={cx} cy={cy} r="8" fill="var(--signal)" opacity=".28" />
            )}
            <circle cx={cx} cy={cy} r="3.4" stroke="white" strokeWidth="1.5" fill="var(--signal)" />
          </g>
        );
      })}
      {peak && max && avg !== max && peak.x < 0.98 ? (
        <path
          transform={"translate(" + px(peak.x) + " " + y(peak.v) + ")"}
          d="M-4 -10H4L0 -4Z"
          fill="#ffe0a0"
        />
      ) : null}
      {count > 0 && count < 3 && (
        <text x="135" y="49" textAnchor="middle">
          {zh ? "正在采集曲线…" : "Collecting samples…"}
        </text>
      )}
      {!count && (
        <text x="154" y="62" textAnchor="middle">
          {zh ? "等待采样" : "No samples yet"}
        </text>
      )}
      <text x="4" y="120">
        −{seconds}s
      </text>
      <text x="154" y="120" textAnchor="middle">
        −{seconds / 2}s
      </text>
      <text x="306" y="120" textAnchor="end">
        {zh ? "当前" : "Now"}
      </text>
    </>
  );
});

export function MonitorScope({
  series,
  seconds,
  zh,
  modelId,
  paused,
}: {
  series: Reading[];
  seconds: number;
  zh: boolean;
  modelId?: string;
  paused: boolean;
}) {
  const [channel, change] = useState<Signal>("tps");
  const [cursor, move] = useState<number | null>(null);
  const [compare, toggle] = useState(false);
  const reference = useMemo(
    () => (compare && modelId ? seriesFor(series, channel, seconds) : null),
    [compare, modelId, channel, seconds, series],
  );
  const trace = useMemo(() => {
    const primary = seriesFor(series, channel, seconds, modelId);
    if (reference) primary.ceiling = Math.max(primary.ceiling, reference.ceiling);
    return primary;
  }, [series, channel, seconds, modelId, reference]);
  const points = trace.segments.flat();
  const index = cursor === null ? -1 : nearestPoint(points, cursor);
  const focus = points[index];
  const last = points[points.length - 1];
  const sample = focus ?? (last?.x === 1 ? last : null);
  const [cn, en, tint, ray] = channels[channel];
  const unit = channel === "tps" ? "tok/s" : channel === "ttft" ? "ms" : zh ? cn : en;
  const label = zh ? cn : en;
  const value = show(sample?.v, sample?.estimated);
  const caption = focus
    ? clock(focus.ts)
    : channel === "ttft"
      ? zh
        ? "平均首字"
        : "Avg. TTFT"
      : channel === "tps"
        ? zh
          ? "吞吐速度"
          : "Throughput"
        : channel === "streams"
          ? zh
            ? "并发流"
            : "Streams"
          : zh
            ? "活跃会话"
            : "Sessions";
  const end = points.length - 1;
  return (
    <div
      className="instruments"
      data-paused={paused}
      style={
        {
          "--signal": channel === "tps" ? "var(--theme)" : tint,
          "--ray": channel === "tps" ? "var(--theme-ray)" : ray,
        } as CSSProperties
      }
    >
      <Dial
        value={value}
        label={caption}
        unit={unit}
        fraction={(sample?.v ?? 0) / trace.ceiling}
        ceiling={trace.ceiling}
      />
      <div className="scope-panel">
        <div className="scope-tabs">
          {(modelId ? (["tps", "streams"] as const) : (["tps", "ttft", "sessions", "streams"] as const)).map(
            (key) => (
              <button
                type="button"
                key={key}
                aria-pressed={key === channel}
                onClick={() => {
                  change(key);
                  move(null);
                }}
              >
                {channels[key][zh ? 0 : 1]}
              </button>
            ),
          )}
          {modelId && (
            <button className="monitor-compare" aria-pressed={compare} onClick={() => toggle((v) => !v)}>
              {zh ? "全局对照" : "Compare total"}
            </button>
          )}
          <span>
            {points.length} {zh ? "个样本" : points.length === 1 ? "sample" : "samples"}
          </span>
        </div>
        <svg
          className="scope"
          viewBox="0 0 356 125"
          tabIndex={points.length ? 0 : -1}
          role="slider"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={Math.max(0, end)}
          aria-valuenow={Math.max(0, index < 0 ? end : index)}
          aria-valuetext={value + " " + unit + (focus ? " · " + clock(focus.ts) : "")}
          onPointerMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            move((((e.clientX - r.left) * 356) / r.width - 6) / 296);
          }}
          onPointerLeave={() => move(null)}
          onBlur={() => move(null)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              move(null);
              return;
            }
            if (!points.length || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
            e.preventDefault();
            const n =
              e.key === "Home"
                ? 0
                : e.key === "End"
                  ? end
                  : (index < 0 ? end : index) + (e.key === "ArrowLeft" ? -1 : 1);
            move(points[Math.max(0, Math.min(end, n))].x);
          }}
        >
          <Plot reference={reference} trace={trace} seconds={seconds} zh={zh} />
          {focus && (
            <g>
              <path d={"M" + px(focus.x) + " 6V104"} stroke="white" strokeDasharray="3 3" />
              <circle
                cx={px(focus.x)}
                cy={py(focus.v, trace.ceiling)}
                r="5"
                fill="#0a1425"
                stroke="#fff"
                strokeWidth="2"
              />
            </g>
          )}
        </svg>
        <div className="scope-meta">
          <span>
            {zh ? "均值" : "Avg"} <b>{show(trace.avg, trace.estimated)}</b>
          </span>
          <span title={zh ? "窗口内样本的第 95 百分位" : "95th percentile of sampled readings"}>
            P95 <b>{show(trace.p95, trace.estimated)}</b>
          </span>
          <span>
            {zh ? "峰值" : "Peak"} <b>{show(trace.max, trace.estimated)}</b>
          </span>
        </div>
      </div>
    </div>
  );
}
