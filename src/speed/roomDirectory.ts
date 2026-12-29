import { useEffect, useMemo, useRef } from "react";
import type { SpeedDevice, SpeedHudSnapshot } from "./types";

export type RoomLabel = { device?:string; room?:string; pinned?:boolean };
export function roomLabel(id:string): RoomLabel {
  try {
    const v=JSON.parse(localStorage.getItem("office-label-v1/"+id)??"{}");
    return { device:typeof v.device==="string"?v.device.slice(0,28):"", room:typeof v.room==="string"?v.room.slice(0,28):"", pinned:v.pinned===true };
  } catch {return {};}
}
export function roomTitle(d:SpeedDevice, label=roomLabel(d.id)) {
  return label.room || label.device || d.name || d.id.slice(0,8);
}

// Keep only the name and last observation in memory. Never retain stale work.
export function recentRooms(network: SpeedHudSnapshot["network"], previous:SpeedDevice[], now:number) {
  const connected=network?.status==="ws" || network?.status==="http";
  if(!connected) return [];
  const devices=network.devices;
  const current=devices.filter(d=>d.included && !d.local && d.models)
    .map(d=>({id:d.id,name:d.name,local:false,included:true,estimated:false,tps:0,models:[],lastSeen:now}));
  return [...current,...previous.filter(d=>d.lastSeen && now-d.lastSeen<86400000 && now>=d.lastSeen && !devices.some(v=>v.id===d.id))].slice(0,24);
}
export function useRoomHistory(network:SpeedHudSnapshot["network"], now:number) {
  const last=useRef<SpeedDevice[]>([]);
  const recent=useMemo(()=>recentRooms(network,last.current,now),[network,now]);
  useEffect(()=>{last.current=recent;},[recent]);
  return recent.filter(d=>!network?.devices.some(v=>v.id===d.id));
}
