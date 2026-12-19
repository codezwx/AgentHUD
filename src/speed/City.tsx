import { memo, useEffect, useState } from "react";
import type { SpeedHudSnapshot } from "./types";
import { getSpeedHudSnapshot } from "./api";
import { resolveVendor } from "./vendors";

const Skyline = memo(function Skyline() {
  return (
    <>
      {Array.from({ length: 64 }, (_, i) => {
        const h = 40 + ((i * 157) % 169);
        return (
          <rect
            key={i}
            x={i * 21 - 16}
            y={540 - h}
            width={27 + (i % 3) * 10}
            height={h}
            fill={i % 2 ? "#51386c" : "#392e60"}
          />
        );
      })}
    </>
  );
});

export function City({ s, wall = false }: { s: SpeedHudSnapshot | null; wall?: boolean }) {
  const speed = s?.totalTps ?? 0;
  return (
    <svg
      className="neon-city"
      viewBox="0 0 1320 720"
      preserveAspectRatio={wall ? "xMidYMid slice" : "xMidYMid meet"}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="dusk" x2="0" y2="1">
          <stop stopColor="#0c1435" />
          <stop offset=".42" stopColor="#614495" />
          <stop offset=".68" stopColor="#ff8d86" />
          <stop offset="1" stopColor="#101333" />
        </linearGradient>
        <linearGradient id="sun" x2="0" y2="1">
          <stop stopColor="#ffe6ac" />
          <stop offset="1" stopColor="#ff76ac" />
        </linearGradient>
        <pattern id="windows" width="16" height="21" patternUnits="userSpaceOnUse">
          <path d="M3 4h9v10H3z" fill="white" />
        </pattern>
        <pattern id="stars" width="173" height="103" patternUnits="userSpaceOnUse">
          <path fill="#fff9" d="M34 78h2v2h-2zM126 25h3v3h-3zM80 48h1v1h-1z" />
        </pattern>
      </defs>
      <path fill="url(#dusk)" d="M0 0H1320V720H0z" />
      <path fill="url(#stars)" d="M0 0H1320V360H0z" />
      <circle cx="671" cy="327" r="158" fill="url(#sun)" />
      <path d="M0 360H1320M0 385H1320M0 415H1320" stroke="#d47799" strokeWidth="7" />
      <Skyline />
      {[230, 351, 174, 309, 228].map((height, i) => {
        const m = s?.models[i];
        const c = resolveVendor(m?.modelId, m?.provider)?.accent2 ?? "#89ebff";
        return (
          <g key={i} transform={`translate(${146 + i * 225} ${546 - height})`}>
            <path d="M32 0v-53m68 53v-26" stroke="#231e46" strokeWidth="5" />
            <circle cx={32} cy={-54} r="4" fill={m ? c : "#db618b"} />
            <rect width="132" height={height} fill="#201d42" />
            <rect x={132} y={15} width={42} height={height} fill="#141733" />
            <rect x={10} y={12} width={112} height={height - 20} fill={c} opacity={m?.tps ? 0.7 : 0.08} />
            <rect
              x={10}
              y={12}
              width={112}
              height={height - 20}
              fill="url(#windows)"
              opacity={m?.tps ? 0.55 : 0.04}
            />
            {Array.from({ length: Math.floor(height / 21) }, (_, j) => (
              <path
                key={j}
                d={`M7 ${12 + j * 21}h119`}
                stroke="#201d42"
                strokeWidth={j % 4 === i % 4 ? 16 : 9}
              />
            ))}
            <path d={`M0 0h132v${height}`} stroke={m?.tps ? c : "#644582"} fill="none" strokeWidth={5} />
            {m && !wall && (
              <text x={65} y={-68} fill="white" fontSize={30} fontWeight={700} textAnchor="middle">
                {resolveVendor(m.modelId, m.provider)?.en ?? m.modelId.slice(0, 9)}
              </text>
            )}
          </g>
        );
      })}
      <path fill="#11152e" d="M0 540H1320V720H0z" />
      {Array.from({ length: 19 }, (_, i) => (
        <path key={i} d={`M${(i - 9) * 175 + 660} 720L660 540`} stroke="#583169" strokeWidth="2" />
      ))}
      {[546, 554, 566, 584, 611, 652, 710].map((y) => (
        <path key={y} d={`M0 ${y}H1320`} stroke="#71336f" strokeWidth="2" />
      ))}
      <path d="M0 514H1320M0 533H1320" stroke="#150e30" strokeWidth="17" />
      <g className="city-cars" style={{ animationDuration: 8 / (1 + speed / 60) + "s" }}>
        <path d="M0 508H1800" stroke="#ff669b" strokeWidth="5" strokeDasharray="57 223" />
        <path d="M0 529H1800" stroke="#63e7ff" strokeWidth="4" strokeDasharray="22 118" />
      </g>
    </svg>
  );
}

export function Wallpaper() {
  const [s, set] = useState<SpeedHudSnapshot | null>(null);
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
  return <City s={s} wall />;
}
