import { useLayoutEffect, useMemo, useRef, useSyncExternalStore, type RefObject } from "react";
import type { CharacterId } from "./officeModel";
import { RigPlayer } from "./rig/RigPlayer";
import { typingAdapter, TypingMotion } from "./rig/typingPose";
import { intensityForTps } from "./speedModel";
import "./typing.css";
import { subscribeLook, suit } from "./outfit";
import { material, patternSource, seatedPattern } from "./rig/costume";

// Static typing portraits use the same cell and offsets as the animated mesh.
export function StillCostume({team}:{team:CharacterId}) {
  const canvas=useRef<HTMLCanvasElement>(null);
  const style=useSyncExternalStore(subscribeLook,()=>suit(team),()=>0 as const);
  useLayoutEffect(()=>{
    if(!style) return;
    const source=patternSource();
    const paint=()=>{
      const image=material(style);
      const ctx=canvas.current?.getContext("2d");
      if(image && ctx) {
        ctx.clearRect(0,0,627,627);
        ctx.drawImage(seatedPattern(image,team),0,0);
      }
    };
    if(source.complete) paint();
    else source.addEventListener("load",paint);
    return ()=>source.removeEventListener("load",paint);
  },[style,team]);
  return style ? <canvas width={627} height={627} ref={canvas} style={{width:"100%",height:"100%"}}/> : null;
}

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
