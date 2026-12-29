import { useLayoutEffect, useRef, useState } from "react";
import { VENDORS } from "./vendors";
import { Portrait, useOfficeSheet } from "./OfficeActor";
import { customLook, defaultLook, look, saveLook, suit, uniforms, type Style, type Look } from "./outfit";
import type { RigPlayer } from "./rig/RigPlayer";
import type { SpeedCharacterPack, CharacterSourceAdapter } from "./types";
import { loadArt } from "./wardrobeArt";
import { hasOfficeSheets, deskAdapter, paintFrame } from "./officeFrames";
import { SeatedPortrait } from "./SeatedPortrait";
import { characterId } from "./officeModel";
import "./wardrobe.css";

const options=VENDORS.filter(v=>hasOfficeSheets(v.packId));
const angles=[["全身","Full"],["工位","Desk"],["行走","Walk"],["端杯","Cup"],["坐下","Sit"]];
const steps=[[0,1,2,3],[7],[4,5,6,7,7,7,7,7,6,5,4,4]];

function ActionPreview({id,view,style,reduced,zh}:{
  id:string; view:number; style:Style; reduced:boolean; zh:boolean;
}) {
  const canvas=useRef<HTMLCanvasElement>(null);
  const sheet=useOfficeSheet(id,undefined,deskAdapter,view===4?"office-front":"office");
  const [failed,setFailed]=useState(false);
  const tick=useRef(0);
  useLayoutEffect(()=>{
    const node=canvas.current;
    if(!sheet || !node) return;
    const mode=view===4?"sit":view===3?"coffee":"side";
    const cycle=steps[view-2];
    const draw=()=>{
      const index=reduced?cycle[Math.min(3,cycle.length-1)]:cycle[tick.current++ % cycle.length];
      paintFrame(node,sheet,{mode,index,flip:false},true,style);
      const ratio=mode==="sit"?sheet.frames[index][3]/sheet.frames[4][3]:1;
      node.style.height=83*ratio+"%";
    };
    let timer:number|undefined;
    let cancelled=false;
    const run=()=>{
      if(cancelled) return;
      draw();
      if(!reduced && cycle.length>1)timer=window.setInterval(draw,view===4?210:170);
    };
    setFailed(false);
    if(style) void loadArt(style,"walk").then(run,()=>{if(!cancelled)setFailed(true);});
    else run();
    return ()=>{cancelled=true;window.clearInterval(timer);};
  },[sheet,view,style,reduced]);
  return <>
    <canvas ref={canvas} className="pose-demo" data-reduced={reduced}/>
    {failed && !!style && <small role="alert">{zh?"服装加载失败":"Outfit unavailable"}</small>}
  </>;
}

export function Wardrobe({zh,packs,adapter,close,back,reduced,initial}:{
  initial?:string; back?:()=>void; zh:boolean; packs:SpeedCharacterPack[]; adapter?:CharacterSourceAdapter; close:()=>void; reduced:boolean;
}) {
  const [id,select]=useState(options.find(v=>v.packId===initial)?.packId ?? "gpt");
  const list=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    list.current?.querySelector("[aria-pressed=true]")?.scrollIntoView({block:"nearest"});
  },[id]);
  const [angle,changePose]=useState(0);
  const stage=useRef<HTMLDivElement>(null);
  const [,setReady]=useState(false);
  const team=characterId(id);
  const style=suit(id);
  const [error,fail]=useState(false);
  const [,redraw]=useState(0);
  const [pose,ready]=useState<string|null>(null);
  const player=useRef<RigPlayer>(null);
  const outfit=look(id);
  const extra=customLook(id,packs);
  const alternatives=packs.filter(p=>p.origin==="extra");
  function set(value:Look) {
    try { saveLook(id,value); fail(false); redraw(n=>n+1); }
    catch { fail(true); }
  }
  const view=team && !extra ? angle : 0;
  const title=zh?"角色衣橱":"Wardrobe";
  return <section className="wardrobe" role="dialog" aria-label={zh?"角色衣橱":"Wardrobe"}
    onKeyDown={e=>{if(e.key==="Escape"){e.stopPropagation();close();}}}>
    <div className="wardrobe-bar">
      {back && <button onClick={back}>‹ {zh?"布置":"Room"}</button>}
      <strong>{title}</strong>
      <button onClick={()=>set(defaultLook)}>{zh?"还原此角色":"Reset"}</button>
      <button className="finish" autoFocus onClick={close}>{zh?"完成":"Done"}</button>
    </div>
    <article>
      <div className="look-list" ref={list}>{options.map(v=>
        <button key={v.id} aria-pressed={v.packId===id} onClick={()=>select(v.packId)}>{zh?v.zh:v.en}</button>)}</div>
      <div className="look-preview">
        <div className="look-stage">
          {view>=2 ? <ActionPreview key={id+view} id={id} view={view} style={style} reduced={reduced} zh={zh}/> :
            view===1 && team ? <SeatedPortrait key={team} team={team} stage={stage} seat={0}
            active working={!reduced} tps={44} ready={setReady} closeUp visible/> :
            <Portrait key={extra?.dir??id} id={extra?.id??id} ready={ready} pack={extra} adapter={adapter}
              action="pause" player={player} direction={1} tps={0} reduced={reduced} zh={zh}/>}
          {view===0 && pose==="error" && <small role="alert">{zh?"加载失败，请还原":"Unavailable · Reset"}</small>}
        </div>
        <div className="look-angles">
          {angles.map(([cn,en],i)=><button key={en} disabled={i>0 && (!team||!!extra)}
            aria-pressed={view===i} onClick={()=>changePose(i)}>{zh?cn:en}</button>)}
        </div>
      </div>
      <div className="look-choices">
        <b>{zh?"选择套装":"Outfits"}</b>
        <div className="look-cards">{uniforms.slice(0,4).map(([cn,en],i)=><button key={cn} data-style={i}
          aria-pressed={!extra && style===i} onClick={()=>set({extra:"",style:i as Style})}>
          {i ? <i/> : <svg width="54" height="65" viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <path d="M18 14h-5L4 23l6 6 5-4v13h18V25l5 4 6-6-9-9h-5q-6 10-12 0Z" strokeLinejoin="round"/>
            <path d="M15 34h18M11 17l-4 5M38 17l4 5"/></svg>}
          <span>{zh?cn:en}</span>
        </button>)}</div>

        <b>{zh?"节日限定":"Seasonal"}</b>
        <div className="look-cards seasonal">{uniforms.slice(4).map(([cn,en],i)=><button key={cn} data-style={i+4}
          aria-pressed={!extra && style===i+4} onClick={()=>set({extra:"",style:(i+4) as Style})}>
          <i/><span>{zh?cn:en}</span></button>)}</div>
        {alternatives.length>0 && <><b>{zh?"本地外观":"Local outfits"}</b>{alternatives.map(p=><button key={p.dir}
          aria-pressed={extra?.dir===p.dir} onClick={()=>set({extra:p.dir})}>
          {(zh && p.name["zh-Hans"]) || p.name.en || p.id}</button>)}</>}
        {outfit.extra && !extra && <p>{zh?"角色包不可用，沿用原画。":"Pack missing. Using original."}</p>}
        {error ? <p role="alert">{zh?"本机保存失败":"Local save failed"}</p> :
          <p>{zh?"按角色自动保存，仅在办公室生效。":"Saved per character for Office only."}</p>}
      </div>
    </article>
  </section>;
}
