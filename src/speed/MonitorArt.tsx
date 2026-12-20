import { useState, type CSSProperties } from "react";
import { CharacterStage } from "./CharacterStage";
import { crewAdapter, crewPack } from "./crewAssets";
import { makeT } from "./i18n";
import { intensityForTps } from "./speedModel";
import { characterId } from "./officeModel";
import { characterPaint } from "./teams";
import { Pilot } from "./RaceCar";
import type { Member } from "./roster";
import type { CrewGesture } from "./rig/crewMotion";
type Target = Pick<Member, "id" | "name" | "source" | "color" | "vendor">;

export function Portrait({ model }: { model: Target }) {
  const id = characterId(model.vendor?.packId);
  return (
    <span className="monitor-face" aria-hidden>
      {id ? <Pilot team={id} /> : model.name.slice(0, 1).toUpperCase()}
    </span>
  );
}
export const paint = (m: Target) =>
  ({ "--paint": characterPaint(m.vendor?.packId, m.color) }) as CSSProperties;
export function FeaturedArt({
  target,
  model,
  paused,
  cheer = false,
  gesture,
  zh,
}: {
  target: Target;
  model?: Member;
  paused: boolean;
  cheer?: boolean;
  gesture?: CrewGesture;
  zh: boolean;
}) {
  const [ready, show] = useState(false);
  const vendor = target.vendor;
  const pack = vendor && crewPack(vendor.packId);
  const resting = !model;
  const band = resting ? "idle" : "boost";
  return (
    <div className="monitor-art" data-ready={ready} aria-hidden>
      <div className="beacon" />
      <div className="beacon" />
      <Portrait model={target} />
      {pack && vendor && (
        <CharacterStage
          choice={{ pack, vendor, pinned: true }}
          adapter={crewAdapter}
          gesture={gesture}
          placeholder=""
          desiredBand={band}
          poseOverride={cheer ? "cheer" : model?.taskActive && model.kind !== "output" ? "focus" : null}
          intensity={model ? Math.max(0.13, intensityForTps(model.tps)) : 0}
          customImage={null}
          crossfade
          frozenTimeSec={paused ? 1.25 : null}
          reducedMotion={paused || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches}
          t={makeT(zh ? "zh" : "en")}
          onInfo={({ phase }) => {
            if (phase !== "loading") show(phase === "ready");
          }}
        />
      )}
    </div>
  );
}
