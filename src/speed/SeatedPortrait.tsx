import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import type { CharacterId } from "./officeModel";
import { RigPlayer } from "./rig/RigPlayer";
import { typingAdapter, TypingMotion } from "./rig/typingPose";
import { intensityForTps } from "./speedModel";
import "./typing.css";
import { subscribeLook, suit } from "./outfit";
import { loadArt, seatedAtlas } from "./wardrobeArt";
import { typingAsset } from "./rig/typingPose";

// Static typing portraits use the same cell and offsets as the animated mesh.
export function StillCostume({team}:{team:CharacterId}) {
  const canvas=useRef<HTMLCanvasElement>(null);
  const [failed,fail]=useState(false);
  const style=useSyncExternalStore(subscribeLook,()=>suit(team),()=>0 as const);
  useLayoutEffect(()=>{
    if(!style) return;
    fail(false);
    const source=new Image();
    source.src=typingAsset(team);
    const node=canvas.current!;
    let disposed=false;
    void Promise.all([loadArt(style,"desk"),source.decode()]).then(()=>{
      if(disposed)return;
      const ctx=node.getContext("2d")!;
      ctx.clearRect(0,0,627,627);
      ctx.drawImage(seatedAtlas(source,team,style),0,0);
    }).catch(()=>{if(!disposed)fail(true);});
    return ()=>{disposed=true;};
  },[style,team]);
  return <span className="split-still" style={{backgroundImage:!style || failed ? `url("${typingAsset(team)}")` : "none"}}>
    {!!style && <canvas width={627} height={627} ref={canvas} hidden={failed} style={{width:"100%",height:"100%"}}/>}
  </span>;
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
  const style=useSyncExternalStore(subscribeLook,()=>suit(team),()=>0 as const);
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
    return () => {
      player.dispose();
      playing.current = null;
      ready(false);
    };
  }, [team, ready]);
  useLayoutEffect(()=>{
    const player=playing.current;
    if(player?.webgl2Available)void player.setPose(team,"seated");
  },[team,style,ready]);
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
