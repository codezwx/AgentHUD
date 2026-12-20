import { useState, useEffect, useRef, useCallback, useId, type CSSProperties } from "react";
import { teams } from "./teams";
import { VENDORS } from "./vendors";
import { Pilot } from "./RaceCar";
import type { CharacterId } from "./officeModel";
import { dialContact, dialRoles, poses, skins, type DialPose } from "./dialSkins";
import { RigPlayer } from "./rig/RigPlayer";
import { dialRig, DialMotion } from "./rig/dialPose";
import { dialTexture } from "./rig/dialTexture";
import { dialMarks } from "./rig/dialMarks";
import { GaugeArt } from "./DialHousing";
import type { Member } from "./roster";

export const catalog = dialRoles.map((role) => {
  const vendor = VENDORS.find((v) => v.packId === role)!;
  const member: Member = {
    id: "dial-" + role,
    name: vendor.en,
    source: "",
    vendor,
    kind: "idle",
    estimated: false,
    tps: 0,
    streams: 0,
    color: teams[role].paint,
  };
  return { role, member, vendor };
});
const labels = { point: ["指速", "Point"], lean: ["趴表", "Lean"], seats: ["坐下", "Sit"] };

type Drawing = { role: CharacterId; pose: DialPose };
function matches(a: Drawing | null, b: Drawing | null) {
  return a?.role === b?.role && a?.pose === b?.pose;
}
function PoseLayer({
  drawing,
  other,
  active,
  wanted,
  reduced,
  zh,
  present,
}: {
  drawing: Drawing;
  other: Drawing | null;
  active: boolean;
  wanted: boolean;
  reduced: boolean;
  zh: boolean;
  present: (d: Drawing) => void;
}) {
  const { role, pose } = drawing;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [render, setRender] = useState<"loading" | "rig" | "static">(reduced ? "static" : "loading");
  const [fallback, loaded] = useState(false);
  const ready = render === "rig" || (render === "static" && fallback);
  const matte = pose === "point" && Math.floor(teams[role].slot / 6) === 1;
  const filter = useId().replace(/:/g, "");
  useEffect(() => {
    const surface = canvas.current;
    if (!surface || reduced) return;
    let cancelled = false;
    const motion = new DialMotion(role, pose);
    const player = new RigPlayer({
      canvas: surface,
      drive: (rig, values, dt) => motion.update(rig, values, dt),
      onStatus: (s) => {
        if (!cancelled && s.phase === "error") setRender("static");
      },
    });
    player.setAdapter({
      async loadRig() {
        return dialRig(role, pose);
      },
      loadAtlas: () => dialTexture(role, pose),
    });
    void player.setPose(role, pose).then((ok) => {
      if (cancelled) return;
      if (ok) {
        player.start();
        setRender("rig");
      } else setRender("static");
    });
    return () => {
      cancelled = true;
      player.dispose();
      // The outgoing WebGL surface has no use after its short exit transition.
      if (player.webgl2Available && !surface.isConnected)
        surface.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
    };
  }, [role, pose, reduced]);
  useEffect(() => {
    if (ready && wanted && !active) present(drawing);
  }, [ready, active, wanted, present, drawing]);

  const { x, y } = dialContact(role);
  const from = faceCenter(drawing),
    to = faceCenter(other);
  const offset = (d: number) => Math.max(-38, Math.min(38, d * 0.48)) + "px";
  return (
    <div
      className="dial-cel"
      data-kind={pose}
      data-role={role}
      data-ready={active}
      data-render={render}
      aria-hidden={!active}
      style={
        {
          "--cel-y": cellY(drawing) + "px",
          "--enter-x": offset(to.x - from.x),
          "--enter-y": offset(to.y - from.y),
          "--tip-x": x / 512,
          "--tip-y": y / 512,
          "--dial-filter": matte ? "url(#" + filter + ")" : "opacity(1)",
        } as CSSProperties
      }
    >
      {matte && (
        <svg width="0" height="0" aria-hidden>
          <filter id={filter} colorInterpolationFilters="sRGB">
            <feComponentTransfer>
              <feFuncA type="linear" slope="1.55" intercept="-0.55" />
            </feComponentTransfer>
          </filter>
        </svg>
      )}
      {render === "static" ? (
        <span onLoad={() => loaded(true)}>
          <GaugeArt kind={pose} role={role} />
        </span>
      ) : (
        <span className="gauge-cell">
          <canvas ref={canvas} aria-hidden />
        </span>
      )}
      {pose === "point" && (
        <div className="finger-beam">
          <i />
        </div>
      )}
      <span className="pilot-caption">{skins[role].line[zh ? 0 : 1]}</span>
    </div>
  );
}
function dock({ role, pose }: Drawing) {
  return pose === "lean" ? 278 : role === "wenxin" ? 326 : 225;
}
function cellY(drawing: Drawing) {
  const { role, pose } = drawing;
  const contact = pose === "lean" ? dialContact(role).leanY : skins[role].seat;
  return dock(drawing) - (contact / 512) * (pose === "seats" ? 298 : 252);
}

// Both faces travel toward the same midpoint while the support moves.
// The offset is limited so the outer edge of the portrait stays in the HUD.
function faceCenter(d: Drawing | null) {
  if (!d) return { x: 133, y: 125 };
  const [lx, ly, rx, ry] = dialMarks[d.role][d.pose];
  const [left, top, size] =
    d.pose === "point" ? [-58, 80, 322] : d.pose === "lean" ? [2, cellY(d), 252] : [-32, cellY(d), 298];
  return { x: left + ((lx + rx) * size) / 1024, y: top + ((ly + ry) * size) / 1024 };
}

export function DialCompanion({
  role,
  pose,
  zh,
  cycle,
  reduced,
}: {
  role: CharacterId;
  pose: DialPose | null;
  zh: boolean;
  cycle: () => void;
  reduced: boolean;
}) {
  const wanted = pose ? { role, pose } : null;
  const [pair, swap] = useState<{ front: Drawing | null; back: Drawing | null }>({ front: null, back: null });
  const { front, back } = pair;
  const present = useCallback(
    (next: Drawing | null) => {
      swap((old) => (matches(old.front, next) ? old : { front: next, back: reduced ? null : old.front }));
    },
    [reduced],
  );
  useEffect(() => {
    if (!pose) present(null);
  }, [pose, present]);
  useEffect(() => {
    if (!back) return;
    const id = window.setTimeout(
      () => swap((old) => (old.back === back ? { ...old, back: null } : old)),
      310,
    );
    return () => clearTimeout(id);
  }, [back]);
  // Hold the last complete pose through texture decode. A new request evicts a
  // retiring pose first, so even a burst of clicks keeps at most two surfaces.
  const layers: Drawing[] = [];
  if (front) layers.push(front);
  if (wanted && !matches(wanted, front)) layers.push(wanted);
  else if (back) layers.unshift(back);
  const support = [front, back].find((d) => d && d.pose !== "point");
  return (
    <>
      <div
        className="dial-bracket"
        aria-hidden
        data-open={!!front && front.pose !== "point"}
        style={{ "--dock": (support ? dock(support) : 225) + "px" } as CSSProperties}
      >
        <i />
        <i />
        <i />
      </div>
      {layers.map((d) => (
        <PoseLayer
          key={d.role + "-" + d.pose}
          drawing={d}
          other={front}
          active={matches(front, d)}
          wanted={matches(wanted, d)}
          reduced={reduced}
          zh={zh}
          present={present}
        />
      ))}
      <button
        type="button"
        className="pilot-touch"
        title={
          zh ? "点击切换指速、趴表、坐姿与动态立绘" : "Click to point, lean, sit or return to live motion"
        }
        aria-label={zh ? "切换角色动作" : "Cycle character pose"}
        onClick={cycle}
      />
    </>
  );
}
export function DialRack({
  role,
  zh,
  choose,
}: {
  role: CharacterId;
  zh: boolean;
  choose: (role: CharacterId) => void;
}) {
  return (
    <div className="dial-rack">
      <div>
        <strong>{zh ? "表盘图鉴" : "Dial gallery"}</strong>
        <span>
          {skins[role].name[zh ? 0 : 1]} · {teams[role].motif[zh ? 0 : 1]}
        </span>
        <small>{teams[role].slot + 1} / 17</small>
      </div>
      <section>
        {catalog.map(({ role: id, vendor: v }) => (
          <button
            key={id}
            data-dial={id}
            aria-pressed={role === id}
            type="button"
            onClick={() => choose(id)}
            title={(zh ? v.zh : v.en) + " · " + skins[id].name[zh ? 0 : 1]}
            aria-label={zh ? v.zh : v.en}
            style={{ "--paint": teams[id].paint } as CSSProperties}
          >
            <span className="monitor-face">
              <Pilot team={id} />
            </span>
          </button>
        ))}
      </section>
    </div>
  );
}
export function TryControls({
  zh,
  pose,
  act,
  stage,
  expand,
  replay,
  reduced,
}: {
  zh: boolean;
  pose: DialPose | null;
  act: (pose: DialPose | null) => void;
  stage: number;
  expand: () => void;
  replay: () => void;
  reduced: boolean;
}) {
  return (
    <div className="try-controls">
      <div>
        {poses.map((p) => (
          <button
            type="button"
            key={p}
            data-action={p}
            aria-pressed={pose === p}
            onClick={() => act(pose === p ? null : p)}
          >
            {labels[p][zh ? 0 : 1]}
          </button>
        ))}
      </div>
      <div>
        <button
          type="button"
          className="try-turbine"
          onClick={expand}
          title={zh ? "演示机械展开，不改变实际速度" : "Preview the mechanism without changing speed"}
        >
          {zh ? "演示·" : "Demo · "}
          {
            [
              ["合拢", "Closed"],
              ["超频", "Boost"],
              ["红线", "Max"],
            ][stage][zh ? 0 : 1]
          }{" "}
          ⇄
        </button>
        <button
          type="button"
          disabled={reduced}
          title={reduced ? (zh ? "系统已减少动态效果" : "Reduced motion enabled") : undefined}
          className="try-sweep"
          onClick={replay}
        >
          {zh ? "扫表" : "Sweep"} ↻
        </button>
      </div>
    </div>
  );
}
