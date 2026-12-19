import { useState, type CSSProperties } from "react";
import { teams, type TeamId } from "./teams";
import { VENDORS } from "./vendors";
import { sprite } from "./furnishings";
import "./garage.css";

// Sprite coordinates in the 1024x1536 atlas. Each axle has its own pivot
// so the real rims rotate without spinning the arches or redrawing a canvas.
const axles = [
  [121, 400, 129, 30],
  [611, 910, 129, 29],
  [123, 398, 317, 29],
  [646, 915, 317, 30],
  [133, 422, 484, 27],
  [607, 896, 478, 28],
  [132, 404, 661, 28],
  [631, 906, 661, 27],
  [98, 418, 837, 29],
  [629, 900, 841, 30],
  [113, 410, 1015, 29],
  [624, 906, 1015, 29],
  [117, 404, 1166, 27],
  [625, 904, 1166, 26],
  [122, 424, 1328, 30],
  [631, 882, 1334, 28],
  [115, 406, 1488, 29],
  [607, 916, 1488, 30],
];
export function RaceCar({ team }: { team: TeamId | null }) {
  const index = team ? teams[team].slot : 17;
  const [rear, front, y, r] = axles[index];
  const x = (index % 2) * 512,
    top = y - 124;
  const panel = (x: number, y: number, w: number, h: number) => ({
    backgroundSize: 102400 / w + "% " + 153600 / h + "%",
    backgroundPosition: (100 * x) / (1024 - w) + "% " + (100 * y) / (1536 - h) + "%",
  });
  return (
    <span className="race-car" data-car={team ?? "carbon"} aria-hidden style={panel(x, top, 512, 166)}>
      {[rear, front].map((a) => (
        <i
          key={a}
          className="race-spokes"
          style={{
            left: ((a - x - r) / 512) * 100 + "%",
            top: ((124 - r) / 166) * 100 + "%",
            width: (r * 200) / 512 + "%",
            ...panel(a - r, y - r, 2 * r, 2 * r),
          }}
        />
      ))}
    </span>
  );
}
export function Pilot({ team }: { team: TeamId }) {
  const { face } = teams[team];
  return (
    <span className="race-pilot" aria-hidden data-pilot={team}>
      <img
        src={"./race/" + team + ".webp"}
        alt=""
        style={
          {
            left: 50 - face[0] * 3 + "%",
            top: 46 - face[1] * 3.75 + "%",
            "--face-y": 3 - face[1] * 2.75 + 30 + "%",
          } as CSSProperties
        }
      />
    </span>
  );
}
export function Garage({ zh, initial, close }: { zh: boolean; initial: TeamId; close: () => void }) {
  const [id, pick] = useState(initial);
  const team = teams[id];
  return (
    <section
      className="garage"
      role="dialog"
      aria-label={zh ? "车库" : "Garage"}
      onKeyDown={(e) => {
        if (e.key === "Escape") close();
      }}
      style={{ "--paint": team.paint } as CSSProperties}
    >
      <div className="garage-bay">
        <b>
          {zh ? "专属车库" : "Garage"}　/　{String(team.slot + 1).padStart(2, "0")} · 17
        </b>
        <strong>{VENDORS.find((v) => v.packId === id)?.en}</strong>
        <span>{team.name[zh ? 0 : 1]}</span>
        <small>{team.motif[zh ? 0 : 1]}</small>
        <i className="garage-charm" data-charm={id} style={sprite(team.slot)} aria-hidden />
        <Pilot team={id} />
        <RaceCar team={id} />
        <button autoFocus onClick={close} aria-label={zh ? "返回竞速" : "Back to race"}>
          ×
        </button>
      </div>
      <div className="garage-grid">
        {(Object.keys(teams) as TeamId[]).map((key) => (
          <button key={key} aria-pressed={key === id} onClick={() => pick(key)}>
            <RaceCar team={key} />
            <b>{VENDORS.find((v) => v.packId === key)?.en}</b>
          </button>
        ))}
      </div>
    </section>
  );
}
