import { useRef, useState } from "react";
import { VENDORS } from "./vendors";
import { Portrait } from "./OfficeActor";
import { customLook, defaultLook, fabrics, look, saveLook, type Look } from "./outfit";
import type { RigPlayer } from "./rig/RigPlayer";
import type { SpeedCharacterPack, CharacterSourceAdapter } from "./types";
import { hasOfficeSheets } from "./officeFrames";
import "./wardrobe.css";

const options=VENDORS.filter(v=>hasOfficeSheets(v.packId));
export function Wardrobe({zh,packs,adapter,close,reduced}:{
  zh:boolean; packs:SpeedCharacterPack[]; adapter?:CharacterSourceAdapter; close:()=>void; reduced:boolean;
}) {
  const [id,select]=useState("gpt");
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
  return <section className="room-panel wardrobe" role="dialog" aria-label={zh?"角色衣橱":"Wardrobe"}
    onKeyDown={e=>{if(e.key==="Escape")close();}}>
    <div><strong>{zh?"角色衣橱":"Wardrobe"}</strong>
      <button onClick={()=>set(defaultLook)}>{zh?"还原此角色":"Reset character"}</button>
      <button autoFocus onClick={close}>{zh?"完成":"Done"}</button></div>
    <article>
      <div className="look-list">{options.map(v=>
        <button key={v.id} aria-pressed={v.packId===id} onClick={()=>select(v.packId)}>{zh?v.zh:v.en}</button>)}</div>
      <div className="look-stage">
        <Portrait key={extra?.dir??id} id={extra?.id??id} ready={ready} pack={extra} adapter={adapter}
          action="pause" player={player} direction={1} tps={0} reduced={reduced} zh={zh}/>
        {pose==="error" && <small role="alert">{zh?"加载失败，请还原":"Unavailable · Reset"}</small>}
      </div>
      <div className="look-choices">
        <b>{zh?"服装配色":"Fabric"}</b>
        <div>{fabrics.map(([cn,en,color],i)=><button key={cn} aria-pressed={!extra && outfit.color===i}
          onClick={()=>set({extra:"",color:i})}><i style={{background:color}}/>{zh?cn:en}</button>)}</div>
        <p>{zh?"即时保存 · 内置立绘与工位支持配色，行走帧和静态图保留原画。":"Saved locally. Walking frames and stills keep original colors."}</p>
        <b>{zh?"办公室本地外观":"Office outfit packs"}</b>
        {alternatives.length ? alternatives.map(p=><button key={p.dir}
          aria-pressed={extra?.dir===p.dir} onClick={()=>set({color:0,extra:p.dir})}>
          {(zh && p.name["zh-Hans"]) || p.name.en || p.id}</button>) :
          <p>{zh?"在桌面速度悬浮窗设置中添加额外角色包目录，可在此切换整套外观。":"Add a character folder in Speed HUD settings for alternate outfits."}</p>}
        {outfit.extra && !extra && <p>{zh?"角色包不可用，沿用原画。":"Pack missing. Using original."}</p>}
      </div>
    </article>
    {error && <p role="alert">{zh?"本机保存失败":"Local save failed"}</p>}
  </section>;
}
