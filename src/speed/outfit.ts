import type { SpeedCharacterPack } from "./types";

export const fabrics = [
  ["原色","Original","#d4dce9"], ["松石","Jade","#3bb9a9"], ["蔷薇","Rose","#d25e83"],
  ["靛蓝","Indigo","#5263bc"], ["琥珀","Amber","#cd8933"], ["墨黑","Ink","#354257"],
] as const;
export const uniforms = [
  ["原装", "Original"], ["女仆装", "Maid"], ["职业装", "Business"], ["休闲装", "Casual"],
] as const;
export type Style = 0 | 1 | 2 | 3;
export type Look = { color:number; extra:string; style?:Style };
export function suit(id:string): Style {
  const {extra, style} = look(id);
  return !extra && (style === 1 || style === 2 || style === 3) ? style : 0;
}
const cache = new Map<string,Look>();
export const defaultLook: Look = {color:0,extra:""};
const key=(id:string)=>"office-look-v1/"+id;
export function look(id:string):Look {
  const saved=cache.get(id);
  if(saved) return saved;
  let value=defaultLook;
  try {
    const raw=JSON.parse(localStorage.getItem(key(id))??"null");
    if(raw && Number.isInteger(raw.color) && fabrics[raw.color] && typeof raw.extra==="string")
      value={color:raw.color,extra:raw.extra,style:raw.style};
  } catch {}
  cache.set(id,value);
  return value;
}
export function saveLook(id:string,value:Look) {
  localStorage.setItem(key(id), JSON.stringify(value));
  cache.set(id,value);
}
export function customLook(id:string,packs:SpeedCharacterPack[]) {
  const dir=look(id).extra;
  return dir ? packs.find(p=>p.origin==="extra" && p.dir===dir) : undefined;
}
export function garment(name:string,pose:string) {
  if(pose==="seated" && name==="portrait") return 2;
  return /^(topwear|bottomwear|handwear|footwear|legwear)(\d+)?(\.|$)/.test(name) ? 1 : 0;
}
export const dyes = fabrics.map(([, ,hex])=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255));
