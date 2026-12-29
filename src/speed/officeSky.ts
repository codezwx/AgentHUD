import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { WeatherState } from "../island/types";

type Weather = Pick<WeatherState, "ok"|"stale"|"updatedAt"|"icon"|"isDay"|"temp"|"city"|"sunrise"|"sunset">;
const skies: Record<string, number> = {
  sun:1, moon:0, drizzle:2, rain:2, snow:3, thunder:5, storm:5, fog:7, partly:8, cloudy:8,
};
function minute(value?: string) {
  const parts = /^(\d{1,2}):(\d{2})$/.exec(value ?? "");
  return parts && +parts[1] < 24 && +parts[2] < 60 ? +parts[1]*60 + +parts[2] : null;
}
export function officeSky(mode: number, time: number, now: number, data?: Weather | null) {
  const live = mode === 6 && data?.ok && !data.stale && Number.isFinite(data.temp) &&
    now >= data.updatedAt - 60000 && now - data.updatedAt < 2*3600000 &&
    Object.prototype.hasOwnProperty.call(skies,data.icon) ? data : null;
  const date = new Date(now);
  const mins = date.getHours()*60 + date.getMinutes();
  const rise = minute(live?.sunrise) ?? 360;
  const set = minute(live?.sunset) ?? 1080;
  const day = live?.isDay ?? (mins >= rise && mins < set);
  const phase = time || (mode===4 ? 3 : !day ? 4 : Math.abs(mins-rise)<60 ? 1 : Math.abs(mins-set)<=60 ? 3 : 2);
  const weather = mode && mode !== 6 ? mode : live && skies[live.icon]>1 ? skies[live.icon]
    : phase===3 ? 4 : phase===4 ? 0 : 1;
  return { phase, weather, live };
}

// All split rooms read a single cached island snapshot. Never start GPS or call a provider here.
let reading: Promise<Weather|null> | undefined;
function read() {
  if (!reading) reading = invoke<Weather|null>("island_weather").catch(()=>null)
    .finally(()=>{ reading=undefined; });
  return reading;
}
export function useOfficeSky(mode:number, time:number, now:number) {
  const [data,setData] = useState<Weather|null>(null);
  useEffect(()=>{
    if(mode!==6) { setData(null); return; }
    let disposed=false;
    const update=async()=>{
      if(document.hidden) return;
      const value=await read();
      if(!disposed) setData(value);
    };
    void update();
    const timer=window.setInterval(update,60000);
    document.addEventListener("visibilitychange",update);
    return ()=>{ disposed=true; clearInterval(timer); document.removeEventListener("visibilitychange",update); };
  },[mode]);
  return officeSky(mode,time,now||Date.now(),data);
}
