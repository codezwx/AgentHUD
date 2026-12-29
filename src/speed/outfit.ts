import type { SpeedCharacterPack } from "./types";

// 角色和全员暂用原画，办公室继续使用已保存的换装。
export const stageWardrobeEnabled = false;

export const uniforms = [
  ["原装", "Original"], ["女仆装", "Maid"], ["职业装", "Business"], ["休闲装", "Casual"],
  ["春节 · 锦绣", "New Year"], ["圣诞 · 冬青", "Christmas"], ["万圣 · 星月", "Halloween"],
] as const;
export type Style = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export type Look = { extra:string; style?:Style };
export function suit(id:string): Style {
  const {extra, style} = look(id);
  return !extra && (style && Number.isInteger(style) && style > 0 && style < uniforms.length) ? style : 0;
}
const listeners=new Set<()=>void>();
export function subscribeLook(update:()=>void) {
  listeners.add(update);
  return ()=>{ listeners.delete(update); };
}
const cache = new Map<string,Look>();
export const defaultLook: Look = {extra:""};
const key=(id:string)=>"office-look-v1/"+id;
export function look(id:string):Look {
  const saved=cache.get(id);
  if(saved) return saved;
  let value=defaultLook;
  try {
    const raw=JSON.parse(localStorage.getItem(key(id))??"null");
    if(raw && typeof raw.extra==="string")
      value={extra:raw.extra,style:raw.style};
  } catch {}
  cache.set(id,value);
  return value;
}
export function saveLook(id:string,value:Look) {
  localStorage.setItem(key(id), JSON.stringify(value));
  cache.set(id,value);
  for(const update of listeners) update();
}
export function customLook(id:string,packs:SpeedCharacterPack[]) {
  const dir=look(id).extra;
  return dir ? packs.find(p=>p.origin==="extra" && p.dir===dir) : undefined;
}
