import { memo, useMemo } from "react";
import { DialHousing, Sweep } from "./DialHousing";
import type { CharacterId } from "./officeModel";
import { EnergyRing } from "./EnergyRing";
import { dialLabel, gaugeTrace, rangeFor } from "./dialModel";
import { formatTpsCompact } from "./format";
import type { Reading } from "./monitorModel";

const arc = "M81.22 283.17 A145 145 0 1 1 318.78 283.17";
const scale = Array.from({ length: 51 }, (_, i) => {
  const deg = -125 + i * 5,
    rad = (deg * Math.PI) / 180;
  return { deg, x: 200 + 119 * Math.sin(rad), y: 200 - 119 * Math.cos(rad) };
});
const Ticks = memo(function Ticks({ max }: { max: number }) {
  return (
    <>
      <defs>
        <linearGradient id="ion-meter" x1="0" y1="0" x2="1" y2="0">
          <stop stopColor="var(--dial-start,#46ffcd)" />
          <stop offset=".25" stopColor="var(--dial-start,#27edff)" />
          <stop offset=".55" stopColor="var(--metal,#619fff)" />
          <stop offset=".78" stopColor="var(--dial-end,#c07cff)" />
          <stop offset="1" stopColor="var(--dial-end,#ff6189)" />
        </linearGradient>
        <pattern id="ion-grid" width="14" height="14" patternUnits="userSpaceOnUse">
          <path d="M0 14V0H14" fill="none" stroke="#84e1ff" strokeOpacity=".08" strokeWidth="1" />
        </pattern>
        <radialGradient id="ion-glass" cx=".48" cy=".25" r=".8">
          <stop stopColor="var(--glass,#152752)" />
          <stop offset=".55" stopColor="#091429" />
          <stop offset="1" stopColor="#020817" />
        </radialGradient>
      </defs>
      <circle cx="200" cy="200" r="160" fill="url(#ion-glass)" stroke="#b0ebff66" />
      <circle cx="200" cy="200" r="156" fill="url(#ion-grid)" />
      <circle cx="200" cy="200" r="157" stroke="url(#ion-meter)" strokeOpacity=".72" fill="none" />
      <path d={arc} stroke="#263753" strokeWidth="15" fill="none" />
      <path d="M104 277A123 123 0 1 1 296 277" stroke="url(#ion-meter)" strokeOpacity=".19" fill="none" />
      <path
        d="M109 308Q200 383 291 308M123 309Q200 366 277 309"
        stroke="url(#ion-meter)"
        fill="none"
        opacity=".58"
      />
      <path d="M174 338h52l-5 4h-42z" fill="url(#ion-meter)" />
      {scale.map(({ deg, x, y }, i) => (
        <g key={i}>
          <path
            d={i % 10 === 0 ? "M200 43V66" : "M200 45V50"}
            stroke={i % 10 === 0 ? "#eaffff" : "#8498c1"}
            strokeWidth={i % 10 === 0 ? 2 : 1}
            transform={"rotate(" + deg + " 200 200)"}
          />
          {i % 10 === 0 && (
            <text
              x={x}
              y={y}
              textAnchor="middle"
              dominantBaseline="central"
              fill="#d8eaff"
              fontSize="14"
              fontWeight="700"
            >
              {dialLabel((max * i) / 50)}
            </text>
          )}
        </g>
      ))}
    </>
  );
});
const Trace = memo(function Trace({ data }: { data: ReturnType<typeof gaugeTrace> }) {
  return (
    <svg aria-hidden className="dial-wave" viewBox="-3 -3 162 33">
      <defs>
        <linearGradient id="ion-fill" x2="0" y2="1">
          <stop stopColor="var(--ion)" stopOpacity=".55" />
          <stop offset="1" stopColor="var(--ion)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d="M0 24H156M0 12H156M0 0H156" stroke="#b8e7ff44" strokeDasharray="2 4" />
      {data.lines.map((points, i) => {
        const line = "M" + points.join("L"),
          last = points[points.length - 1];
        return (
          <g key={i}>
            <path d={line + "V28H" + points[0][0] + "Z"} fill="url(#ion-fill)" />
            <path d={line} stroke="var(--ion)" strokeWidth="2.1" fill="none" strokeLinejoin="round" />
            <circle cx={last[0]} cy={last[1]} r="2.8" fill="#fff" />
          </g>
        );
      })}
    </svg>
  );
});

// Keep a complete sample visible while the needle eases toward it.
const Readout = memo(function Readout({ target, estimated }: { target: number; estimated: boolean }) {
  const value = target < 10 || target >= 1000000 ? formatTpsCompact(target) : String(Math.round(target));
  return (
    <strong
      className="speed-digits"
      data-reading={value}
      aria-label={(estimated ? "≈" : "") + value + " tok/s"}
    >
      {estimated && <small>≈</small>}
      {Array.from(value, (digit, i) => (
        <span key={value.length - i + "-" + digit}>{digit}</span>
      ))}
    </strong>
  );
});

export function SpeedDial({
  role,
  sweep,
  speed,
  target,
  estimated,
  status,
  reduced,
  seconds,
  changeWindow,
  series,
  zh,
}: {
  role: CharacterId | null;
  sweep: number;
  speed: number;
  target: number | null;
  estimated: boolean;
  status: string;
  reduced: boolean;
  seconds: number;
  changeWindow: () => void;
  series: Reading[];
  zh: boolean;
}) {
  const data = useMemo(() => gaugeTrace(series, seconds), [series, seconds]);
  const max = rangeFor(Math.max(data.peak ?? 0, target ?? 0));
  const fill = Math.min(1, Math.max(0, speed / max));
  const peak = data.peak;
  return (
    <div className="orb" data-range={max} data-tauri-drag-region="">
      <EnergyRing speed={speed} reduced={reduced} />
      <DialHousing role={role} />
      <div className="dial-core">
        <svg className="orb-scale" viewBox="0 0 400 400" aria-hidden>
          <Ticks max={max} />
          <path
            d={arc}
            opacity=".46"
            className="dial-bloom"
            stroke="url(#ion-meter)"
            strokeWidth="24"
            pathLength="1"
            strokeDasharray={fill + " 1"}
            fill="none"
          />
          <path
            d={arc}
            stroke="url(#ion-meter)"
            strokeWidth="15"
            pathLength="1"
            strokeDasharray={fill + " 1"}
            fill="none"
          />
          <path
            d={arc}
            stroke="#040b1e"
            strokeWidth="16"
            pathLength="50"
            strokeDasharray="0.22 0.78"
            strokeDashoffset=".11"
            fill="none"
          />
          {peak != null && peak > 0 && (
            <g transform={"rotate(" + (-125 + (peak / max) * 250) + " 200 200)"}>
              <path d="M194 40H206L200 51Z" fill="#ffd080" stroke="#38220b" strokeWidth="1.1" />
            </g>
          )}
          <g transform={"rotate(" + (-125 + fill * 250) + " 200 200)"}>
            <path className="needle-aura" d="M196 48H204L201 72H199Z" fill="#fff" />
            <path d="M196 48H204L200 74Z" fill="white" stroke="#fff" />
          </g>
          {sweep > 0 && !reduced && <Sweep key={sweep} arc={arc} />}
        </svg>
        <div className="orb-readout">
          <b>
            <i />
            <span>{status}</span>
            <i />
          </b>
          {target == null ? (
            <strong className="dial-missing">—</strong>
          ) : (
            <Readout target={target} estimated={estimated} />
          )}
          <span>{zh ? "总速" : "TOTAL"} · tok/s</span>
        </div>
        <Trace data={data} />
        <button
          type="button"
          className="dial-window"
          onClick={changeWindow}
          title={
            zh ? "切换最近 30 秒或 120 秒的趋势和峰值" : "Switch trend and peak between 30 and 120 seconds"
          }
        >
          <span>{seconds}s</span>
          <b>
            {zh ? "峰值" : "Peak"}{" "}
            {peak === null
              ? "—"
              : (data.peakEstimated ? "≈" : "") +
                (peak >= 1000 && peak < 10000 ? String(Math.round(peak)) : formatTpsCompact(peak))}
          </b>
          <svg
            viewBox="0 0 20 20"
            width="15"
            height="15"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden
          >
            <path d="M2 6H17L13 2M18 14H3L7 18" />
          </svg>
        </button>
      </div>
    </div>
  );
}
