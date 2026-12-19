import { useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import type { CharacterId } from "./officeModel";
import { RigPlayer } from "./rig/RigPlayer";
import { typingAdapter, TypingMotion } from "./rig/typingPose";
import { intensityForTps } from "./speedModel";
import "./typing.css";

export function SeatedPortrait({
  team,
  stage,
  seat,
  active,
  working,
  tps,
  ready,
  closeUp,
  visible,
}: {
  team: CharacterId;
  stage: RefObject<HTMLDivElement | null>;
  seat: number;
  active: boolean;
  working: boolean;
  tps: number;
  ready: (value: boolean) => void;
  closeUp: boolean;
  visible: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const playing = useRef<RigPlayer | null>(null);
  const cycle = useMemo(() => new TypingMotion(team, seat), [team, seat]);
  useLayoutEffect(() => {
    const player = new RigPlayer({
      canvas: canvas.current!,
      office: true,
      onStatus: (s) => {
        if (s.phase === "error") ready(false);
        if (s.phase === "ready") ready(true);
      },
    });
    playing.current = player;
    player.setAdapter(typingAdapter);
    if (player.webgl2Available) void player.setPose(team, "seated");
    return () => {
      player.dispose();
      playing.current = null;
      ready(false);
    };
  }, [team, ready]);
  useLayoutEffect(() => {
    const player = playing.current!;
    player.setStep(0, 0, 0, closeUp ? 300 : 150);
    player.setOfficeActivity(working ? "work" : "pause", 1, cycle);
    player.setIntensity(intensityForTps(tps));
    if (active) player.start();
    else player.stop();
  }, [working, active, cycle, closeUp, tps]);
  return (
    <div ref={stage} className="seated-stage" data-active={visible} data-team={team}>
      <canvas ref={canvas} className={visible && working ? "office-typing" : undefined} />
    </div>
  );
}
