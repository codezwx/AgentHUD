import { useRef, useState, type ReactNode } from "react";
import { suit } from "./outfit";
import { Portrait } from "./OfficeActor";
import { appearance, isWorking, officePack, actionLabel, type Member } from "./roster";
import { deskPortrait, hasOfficeSheets } from "./officeFrames";
import { sprite } from "./furnishings";
import type { RigPlayer } from "./rig/RigPlayer";
import type { SpeedCharacterPack, CharacterSourceAdapter } from "./types";
import type { officeSky } from "./officeSky";
import "./upstairs.css";

export const areas = [["办公区","Desks"],["休息室","Lounge"],["会议室","Meeting"],["游戏房","Arcade"],["观景台","Terrace"]];
export function occupants(rows: Member[], area: number, now: number) {
  if(area===2) return rows.filter(isWorking);
  return rows.filter(m=>!isWorking(m) && (area===1 ||
    (area===3 ? 0 : 1) === (Math.floor(now/60000)+m.id.length)%2));
}

type PeopleProps = { zh:boolean; reduced:boolean; packs:SpeedCharacterPack[]; adapter?:CharacterSourceAdapter };
function Guest({m,area,packs,adapter,reduced,zh,visit}: PeopleProps & {m:Member; area:number; visit:()=>void}) {
  const pack=officePack(m,packs);
  const id=pack?.id??appearance(m)?.packId;
  const fallback=pack?.origin!=="extra" ? deskPortrait(id,isWorking(m)) : undefined;
  const player=useRef<RigPlayer>(null);
  const [ready,setReady]=useState<string|null>(null);
  return <button type="button" className="up-guest" onClick={visit}
    title={m.name+" · "+(zh?"返回工位":"Go to desk")}>
    {id && (pack || hasOfficeSheets(id)) && <Portrait id={id} pack={pack} adapter={adapter}
      reduced={reduced} tps={m.tps} action={area===1?"coffee":area===3?"wave":"pause"}
      ready={setReady} player={player} direction={1} zh={zh} />}
    {fallback && ((!ready && id && !suit(id)) || ready==="error") && <img src={fallback} alt="" />}
    <b>{m.vendor?.en??m.name}</b>
  </button>;
}
export function Upstairs({people,area,go,visit,now,sky,footer,furniture,...options}:PeopleProps & {
  people:Member[]; area:number; go:(area:number)=>void; visit:(m:Member)=>void;
  now:number; sky:ReturnType<typeof officeSky>; footer:ReactNode; furniture:number;
}) {
  const {zh,reduced}=options;
  const [page,more]=useState(0);
  const [preview,show]=useState(false);
  const guests=preview?people:occupants(people,area,now);
  const pages=Math.max(1,Math.ceil(guests.length/3));
  const current=Math.min(page,pages-1);
  const shown=guests.slice(current*3,current*3+3);
  return <>
    <div className="office-navigation">
      <button type="button" onClick={()=>go(0)}>← {zh?"工位":"Desks"}</button>
      <button type="button" onClick={()=>go(area===1?4:area-1)} aria-label={zh?"上一区":"Previous area"}>‹</button>
      <strong>2F · {areas[area][zh?0:1]}</strong>
      <button type="button" onClick={()=>go(area%4+1)} aria-label={zh?"下一区":"Next area"}>›</button>
    </div>
    <div className="upstairs" data-area={area} data-phase={sky.phase} data-still={reduced}
      onKeyDown={e=>{if(e.key==="Escape")go(0);}}>
      {area===1 && <i className="up-sofa" style={sprite(24+furniture)} />}
      {area===2 && <div className="up-board">{shown.map(m=>
        <div key={m.id}>{m.source} · {actionLabel(m.kind,zh)}</div>)}
        {!guests.length && (zh?"暂无工作中的角色":"No active workers")}</div>}
      {area===3 && <div className="up-arcade" aria-hidden><i/><i/><i/></div>}
      {area===4 && <><i className="up-rail"/><div className="studio-window" data-still={reduced} data-weather={sky.weather}>
        {[2,3,5].includes(sky.weather)&&<i className="studio-precip"/>}
      </div></>}
      <div className="up-guests">{shown.map(m=><Guest key={m.id} {...options} m={m} area={area} visit={()=>visit(m)}/>)}</div>
      {area!==4 && <i className="up-table" />}
      <div className="daylight"/>
      <div className="up-status">
        {preview ? (zh?"全员预览":"Preview") : area===2 ? (zh?"工作中的角色":"Working") : area===1 ? (zh?"休息中的角色":"Resting") :
          (zh?"空闲角色每分钟轮换":"Idle guests alternate every minute")} · {guests.length}
        {!!people.length && <button aria-pressed={preview} onClick={()=>{show(!preview);more(0);}}>
          {preview?(zh?"跟随状态":"Live"):(zh?"全员预览":"Show all")}</button>}
        {pages>1 && <button onClick={()=>more((current+1)%pages)}>{current+1} / {pages} →</button>}
      </div>
    </div>
    <footer data-tauri-drag-region="">{footer}</footer>
  </>;
}
