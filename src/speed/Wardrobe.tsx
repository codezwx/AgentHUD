import { useLayoutEffect, useRef, useState } from "react";
import { VENDORS } from "./vendors";
import { Portrait } from "./OfficeActor";
import { customLook, defaultLook, fabrics, look, saveLook, suit, uniforms, type Style, type Look } from "./outfit";
import type { RigPlayer } from "./rig/RigPlayer";
import type { SpeedCharacterPack, CharacterSourceAdapter } from "./types";
import { hasOfficeSheets } from "./officeFrames";
import { SeatedPortrait } from "./SeatedPortrait";
import { characterId } from "./officeModel";
import "./wardrobe.css";

const options=VENDORS.filter(v=>hasOfficeSheets(v.packId));
export function Wardrobe({zh,packs,adapter,close,back,reduced,initial}:{
  initial?:string; back:()=>void; zh:boolean; packs:SpeedCharacterPack[]; adapter?:CharacterSourceAdapter; close:()=>void; reduced:boolean;
}) {
  const [id,select]=useState(options.find(v=>v.packId===initial)?.packId ?? "gpt");
  const list=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    list.current?.querySelector("[aria-pressed=true]")?.scrollIntoView({block:"nearest"});
  },[id]);
  const [atDesk,changePose]=useState(false);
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
  const desk=atDesk && team && !extra;
  const title=zh?"角色衣橱":"Wardrobe";
  return <section className="wardrobe" role="dialog" aria-label={zh?"角色衣橱":"Wardrobe"}
    onKeyDown={e=>{if(e.key==="Escape")close();}}>
    <div className="wardrobe-bar">
      <button onClick={back}>‹ {zh?"布置":"Room"}</button>
      <strong>{title}</strong>
      <button onClick={()=>set(defaultLook)}>{zh?"还原此角色":"Reset"}</button>
      <button className="finish" autoFocus onClick={close}>{zh?"完成":"Done"}</button>
    </div>
    <article>
      <div className="look-list" ref={list}>{options.map(v=>
        <button key={v.id} aria-pressed={v.packId===id} onClick={()=>select(v.packId)}>{zh?v.zh:v.en}</button>)}</div>
      <div className="look-preview">
        <div className="look-stage">
          {desk ? <SeatedPortrait key={team} team={team} stage={stage} seat={0}
            active working={!reduced} tps={44} ready={setReady} closeUp visible/> :
            <Portrait key={extra?.dir??id} id={extra?.id??id} ready={ready} pack={extra} adapter={adapter}
              action="pause" player={player} direction={1} tps={0} reduced={reduced} zh={zh}/>}
          {!desk && pose==="error" && <small role="alert">{zh?"加载失败，请还原":"Unavailable · Reset"}</small>}
        </div>
        <div className="look-angles">
          <button aria-pressed={!desk} onClick={()=>changePose(false)}>{zh?"全身":"Full"}</button>
          <button disabled={!team||!!extra} aria-pressed={!!desk} onClick={()=>changePose(true)}>{zh?"工位":"Desk"}</button>
        </div>
      </div>
      <div className="look-choices">
        <b>{zh?"选择套装":"Outfits"}</b>
        <div className="look-cards">{uniforms.map(([cn,en],i)=><button key={cn} data-style={i}
          aria-pressed={!extra && style===i} onClick={()=>set({extra:"",color:outfit.color,style:i as Style})}>
          {i ? <i/> : <svg width="54" height="65" viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <path d="M18 14h-5L4 23l6 6 5-4v13h18V25l5 4 6-6-9-9h-5q-6 10-12 0Z" strokeLinejoin="round"/>
            <path d="M15 34h18M11 17l-4 5M38 17l4 5"/></svg>}
          <span>{zh?cn:en}</span>
        </button>)}</div>
        {!style && !extra && <>
          <b>{zh?"原装配色":"Original palette"}</b>
          <div className="look-palette">{fabrics.map(([cn,en,color],i)=><button key={cn}
            aria-label={zh?cn:en} title={zh?cn:en} aria-pressed={outfit.color===i}
            onClick={()=>set({extra:"",color:i})}><i style={{background:color}}/></button>)}</div>
        </>}
        {alternatives.length>0 && <><b>{zh?"本地外观":"Local outfits"}</b>{alternatives.map(p=><button key={p.dir}
          aria-pressed={extra?.dir===p.dir} onClick={()=>set({color:0,extra:p.dir})}>
          {(zh && p.name["zh-Hans"]) || p.name.en || p.id}</button>)}</>}
        {outfit.extra && !extra && <p>{zh?"角色包不可用，沿用原画。":"Pack missing. Using original."}</p>}
        {error ? <p role="alert">{zh?"本机保存失败":"Local save failed"}</p> :
          <p>{zh?"按角色自动保存。":"Saved per character."}
            {!!style && (zh?"行走等独立动画帧保留原画。":"Pre-drawn walking frames keep original art.")}</p>}
      </div>
    </article>
  </section>;
}
