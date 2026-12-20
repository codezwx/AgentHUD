import { memo, type CSSProperties } from "react";
import { artCell, type DialPose } from "./dialSkins";
import type { CharacterId } from "./officeModel";

// All four pieces use the same decoded atlas. Diagonal joints keep the
// emblems at twelve, three, six and nine o'clock intact when deployed.
export function GaugeArt({ role, kind }: { role: CharacterId; kind: DialPose | "rims" }) {
  const { url, left, top } = artCell(role, kind);
  return (
    <span className="gauge-cell" data-cell={kind} data-row={top === "0%" ? 0 : 1} aria-hidden>
      <img alt="" draggable={false} style={{ left, top }} src={url} />
    </span>
  );
}
const ports = ["north", "east", "south", "west"] as const;
const ribs = Array.from({ length: 48 }, (_, i) => i * 7.5);
const Turbine = memo(function Turbine() {
  return (
    <svg viewBox="0 0 400 400" aria-hidden className="turbine">
      <defs>
        <linearGradient id="gauge-fin" x2="1" y2=".15">
          <stop stopColor="#10162a" />
          <stop offset=".19" stopColor="#c4d9e8" />
          <stop offset=".4" stopColor="#536375" />
          <stop offset=".87" stopColor="#18243c" />
          <stop offset="1" stopColor="#060914" />
        </linearGradient>
      </defs>
      <circle cx="200" cy="200" r="179" fill="#060c21" stroke="#243549" strokeWidth="3" />
      <circle cx="200" cy="200" r="160" fill="none" stroke="var(--metal)" strokeWidth="28" opacity=".62" />
      <g className="turbine-fins">
        {ribs.map((a) => (
          <g key={a} transform={"rotate(" + a + " 200 200)"}>
            <path fill="url(#gauge-fin)" d="M190 22h18l7 10-13 34h-13l12-33Z" />
            <path fill="var(--ion)" d="M209 33h3l-10 26h-3z" />
          </g>
        ))}
      </g>
      {ports.map((p, i) => (
        <g key={p} transform={"rotate(" + (45 + i * 90) + " 200 200)"}>
          <path fill="#0c1426" stroke="#8499ab" d="M193 49l-4-22 6-15h10l6 15-4 22Z" />
          <path stroke="var(--ion)" strokeWidth="5" d="M200 22v20" />
          <circle cx="200" cy="21" r="3" fill="white" />
        </g>
      ))}
    </svg>
  );
});
export const DialHousing = memo(function DialHousing({ role }: { role: CharacterId | null }) {
  return (
    <div className="dial-housing" aria-hidden>
      <Turbine />
      <div className="gauge-reactor" />
      {ports.map((p) => (
        <div className={"gauge-plate " + p} key={p}>
          {role === "gpt" && p === "north" ? (
            <>
              <GaugeArt role={role} kind="rims" />
              <span className="dragon-crest">
                <GaugeArt role={role} kind="rims" />
              </span>
            </>
          ) : role ? (
            <GaugeArt role={role} kind="rims" />
          ) : (
            <img className="dial-bezel" alt="" draggable={false} src="./gauge/bezel.png" />
          )}
        </div>
      ))}
      <div className="gauge-locks">
        {ports.map((p, i) => (
          <i key={p} style={{ "--turn": 45 + 90 * i + "deg" } as CSSProperties}>
            <b />
          </i>
        ))}
      </div>
    </div>
  );
});
export function Sweep({ arc }: { arc: string }) {
  return (
    <g className="dial-sweep">
      <path
        d={arc}
        pathLength={1}
        stroke="var(--ion)"
        fill="none"
        strokeWidth="18"
        opacity=".6"
        className="sweep-trail"
      />
      <g className="sweep-hand">
        <path d="M200 43V79" stroke="var(--ion)" strokeWidth="10" style={{ filter: "blur(6px)" }} />
        <path d="M195 44H205L200 80Z" fill="white" />
      </g>
    </g>
  );
}
