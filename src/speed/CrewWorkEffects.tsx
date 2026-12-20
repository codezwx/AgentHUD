import { type CSSProperties, useId } from "react";
import { formatTpsCompact } from "./format";
import { appearance, type Member } from "./roster";
import { characterPaint } from "./teams";
import { sprite } from "./furnishings";
import type { Exchange } from "./rig/crewMotion";
import { workingSeats, type WorkNotice } from "./crewWork";
import "./crewWork.css";

// Coordinates of the orbit centres in the unscaled 634px stage.
const centre = (n: number, i: number, detail = false) =>
  detail ? 174.5 : n === 1 ? 317 : n === 2 ? 179.5 + 275 * i : 110.667 + 206.333 * i;
const paint = (m: Member) => characterPaint(appearance(m)?.packId, m.color);
const name = (m: Member) => m.vendor?.en ?? m.name;

export function StarLinks({ visible }: { visible: Member[] }) {
  const seats = workingSeats(visible);
  const key = useId().replace(/:/g, "");
  if (seats.length < 2) return null;
  return (
    <svg className="crew-links" viewBox="0 0 634 70" aria-hidden>
      {seats.slice(1).map((to, i) => {
        const from = seats[i],
          a = centre(visible.length, from) + 50,
          b = centre(visible.length, to) - 50;
        const mid = (a + b) / 2,
          long = to - from > 1;
        const path = long ? `M${a} 43 Q${mid} -25 ${b} 43` : `M${a} 43 Q${mid} 20 ${b} 43`;
        const id = key + "link" + from;
        return (
          <g key={from + "-" + to} data-link={from + "-" + to}>
            <defs>
              <linearGradient id={id}>
                <stop stopColor={paint(visible[from])} />
                <stop offset=".5" stopColor="#fff9d3" />
                <stop offset="1" stopColor={paint(visible[to])} />
              </linearGradient>
            </defs>
            <path d={path} fill="none" stroke={"url(#" + id + ")"} strokeWidth="6" opacity=".28" />
            <path d={path} fill="none" stroke={"url(#" + id + ")"} strokeWidth="2" />
            <path
              className="crew-current"
              d={path}
              fill="none"
              stroke="white"
              strokeWidth="3"
              strokeLinecap="round"
              pathLength="100"
              strokeDasharray="8 92"
            />
            <g transform={`translate(${mid} ${long ? 9 : 31.5})`}>
              <path
                d="M0 -11 Q1 -1 10 0 Q1 1 0 11 Q-1 1 -10 0 Q-1 -1 0 -11"
                fill="#ffdf95"
                stroke="#fffce8"
              />
            </g>
          </g>
        );
      })}
    </svg>
  );
}

function Scroll() {
  return (
    <svg viewBox="0 0 64 60" width="54" height="51" aria-hidden>
      <path fill="#ffe6ab" stroke="#744022" strokeWidth="2" d="M13 9H55L47 50H5Z" />
      <path stroke="#ba864d" strokeWidth="2.3" d="M20 19H44M19 24H36M18 29H41" />
      <path
        fill="#f6c472"
        stroke="#704125"
        strokeWidth="2"
        d="M11 5H55a5 5 0 0 1 0 10H11a5 5 0 0 1 0-10ZM7 44H49a5 5 0 0 1 0 10H7a5 5 0 0 1 0-10Z"
      />
      <path fill="#bc3941" d="M36 35L31 52L39 49L45 55L47 36Z" />
      <circle cx="42" cy="34" r="10" fill="#da4942" stroke="#ffe797" strokeWidth="2" />
      <path d="M42 27L44 32L49 34L44 36L42 41L40 36L35 34L40 32Z" fill="#ffe593" />
    </svg>
  );
}

export function WorkEffects({
  visible,
  event,
  notice,
  zh,
  detail,
}: {
  visible: Member[];
  event: Exchange;
  notice: WorkNotice;
  zh: boolean;
  detail: boolean;
}) {
  const a = centre(visible.length, event.from, detail),
    owner = visible[event.from];
  const robot = event.to < 0;
  const b = robot ? a + (event.from === 0 ? 99 : -99) : centre(visible.length, event.to, detail);
  const dir = b > a ? 1 : -1;
  const style = {
    "--actor": a + "px",
    "--start": a + dir * 38 + "px",
    "--end": b - (robot ? 0 : dir * 38) + "px",
    "--partner": b + "px",
    "--hue": paint(owner),
  } as CSSProperties;
  const partner = robot ? (zh ? "助手" : "Helper") : name(visible[event.to]);
  return (
    <div className="crew-work" data-work={notice.kind} style={style}>
      {notice.kind === "dispatch" ? (
        <>
          <span className="crew-scroll">
            <Scroll />
          </span>
          {robot ? (
            <span className="crew-helper" style={sprite(17)} />
          ) : (
            <span className="crew-received">✓</span>
          )}
          <span className="crew-ribbon">
            {zh ? "委派" : "Task"} → {partner}
          </span>
        </>
      ) : (
        <>
          <span className="crew-laurel" aria-hidden>
            <svg viewBox="0 0 60 42" width="50">
              <path
                d="M7 10L20 21L30 5L40 21L53 10L47 34H13Z"
                fill="#ffc24e"
                stroke="#fff5c5"
                strokeWidth="2"
              />
              <path d="M14 38H46" stroke="#fff1a8" strokeWidth="4" strokeLinecap="round" />
              <path d="M30 16L35 24L30 31L25 24Z" fill="#b95452" />
              {[7, 30, 53].map((x) => (
                <circle key={x} cx={x} cy={x === 30 ? 5 : 10} r="3.5" fill="#fff3b6" />
              ))}
            </svg>
          </span>
          {visible.map((m, i) =>
            i === event.from ? null : (
              <span
                className="crew-applause"
                key={m.id}
                style={{
                  left: centre(visible.length, i) + (i < event.from ? 66 : -66) + "px",
                  color: paint(m),
                }}
              >
                ✦ ✧
              </span>
            ),
          )}
          <span className="crew-ribbon">
            {zh ? "新纪录" : "Best"}　{notice.estimated ? "≈" : ""}
            {formatTpsCompact(notice.value)} t/s
          </span>
        </>
      )}
    </div>
  );
}
