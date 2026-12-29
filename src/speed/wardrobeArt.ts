import type { CharacterId } from "./officeModel";
import type { Style } from "./outfit";

export type Worn = Exclude<Style,0>;
type Page = "holiday"|"bodies"|"typing"|"walkHoliday"|"walkBase"|"wheel"|"locks"|"pins"|"accessories";
const images=new Map<Page,HTMLImageElement>();
export function art(page:Page){
  let image=images.get(page);
  if(!image){
    image=new Image();
    image.src="./office-wardrobe/"+page+".webp";
    images.set(page,image);
  }
  return image;
}
export const motionPage=(style:Style)=>style>3?"walkHoliday":"walkBase";
export const bodyPage=(style:Style)=>style>3?"holiday":"bodies";
export function pagesFor(style:Style,kind:"walk"|"desk"|"rig",id?:string){
  if(!style) return [];
  const pages:Page[]=["pins",kind==="walk"?motionPage(style):kind==="desk"?"typing":bodyPage(style)];
  if(kind==="walk")pages.push(bodyPage(style));
  if(kind==="walk" || (id==="gpt" && kind==="rig"))pages.push("accessories");
  if(kind!=="rig")pages.push("locks");
  if((!id || id==="wenxin") && kind!=="desk")pages.push("wheel");
  return pages.map(art);
}
export function loadArt(style:Style,kind:"walk"|"desk"|"rig",id?:string){
  return Promise.all(pagesFor(style,kind,id).map(image=>image.decode()));
}
export function surface(w:number,h:number) {
  const c=document.createElement("canvas");
  c.width=w; c.height=h;
  const ctx=c.getContext("2d")!;
  ctx.imageSmoothingQuality="high";
  return ctx;
}

// Shared coordinates for the badge, neckline, hair and sleeves in each
// 200px reference portrait. Left/right edges follow the locks to the desk.
export const cuts:Record<CharacterId,[pin:number,x:number,y:number,left:number,right:number,base:number]>={
  claude:[0,106,70,49,161,182],deepseek:[1,110,86,55,161,177],
  gemini:[2,108,78,51,163,176],glm:[3,108,75,47,166,177],
  gpt:[4,105,84,55,154,181],grok:[5,106,82,47,165,176],
  hunyuan:[6,104,70,42,167,182],jev:[7,106,78,41,170,179],
  kimi:[8,103,78,43,157,178],llama:[9,108,85,41,173,181],
  minimax:[10,106,94,30,173,180],mistral:[11,111,90,46,170,181],
  perplexity:[12,105,67,33,175,181],qwen:[13,113,84,46,180,182],
  rwkv:[14,104,92,50,152,182],seed:[15,106,80,41,168,180],
  wenxin:[16,106,86,44,168,180],
};

export function badge(ctx:CanvasRenderingContext2D,id:CharacterId,x:number,y:number,d:number){
  const i=cuts[id][0];
  const pins=art("pins");
  const w=pins.width/5,h=pins.height/4;
  ctx.drawImage(pins,w*(i%5)+4,h*Math.floor(i/5)+4,w-8,h-8,x-d/2,y-d/2,d,d);
}

export function locks(ctx:CanvasRenderingContext2D,id:CharacterId,x:number,y:number,w:number,h:number){
  const n=cuts[id][0],l=n%6*256+(n%6?6:1);
  ctx.drawImage(art("locks"),l,Math.floor(n/6)*334+12,250,321,x-w/2,y,w,h);
}

export function chairBody(ctx:CanvasRenderingContext2D,style:Worn,row:number){
  const w=1774/6;
  const top=[0,298,588][row];
  ctx.drawImage(art("wheel"),(style-1)*w,top,w,293,-148,-34,296,293);
}

export function seatedAtlas(source:CanvasImageSource,id:CharacterId,style:Worn){
  const ctx=surface(1254,1254);
  // Retain the original eyelid cells for the blink mesh.
  ctx.drawImage(source,0,0);
  ctx.clearRect(0,0,627,627);
  const [,x,y,l,r,base]=cuts[id];
  const scale=627/200;
  ctx.scale(scale,scale);
  const original=()=>ctx.drawImage(source,0,0,627,627,0,0,200,200);
  locks(ctx,id,x,y-40,Math.min(165,r-l+28),base-y+40);
  ctx.save();
  const outer=id!=="minimax" && id!=="seed" && id!=="mistral";
  const outside=new Path2D(`M0 0H200V200H0Z M${x-12} ${y-4} L${l+6} ${y+1} Q${l-1} ${y+35} ${l-10} ${base-6} L${l-32} 200 H${r+25} L${r+10} ${base-5} Q${r+2} ${y+32} ${r-5} ${y+2} L${x+12} ${y-4} Z`);
  if(outer){
    ctx.clip(outside,"evenodd");
    original();
  } else {
    ctx.clip(new Path2D(`M0 0H200V${y-14}L${x+18} ${y-8}L${x} ${y+1}L${x-18} ${y-8}L0 ${y-14}Z`));
    original();
  }
  ctx.restore();
  ctx.save();
  ctx.clip(new Path2D(`M${x-43} ${base-5}h86l6 18h-98Z`));
  original();
  ctx.restore();
  // The keyboard stays fixed while the rig drives the new fingertips.
  const top=y-11, width=Math.min(146,Math.max(114,(base-top)*1.24));
  const i=style-1;
  ctx.drawImage(art("typing"),i%3*512,Math.floor(i/3)*512+21,512,476,
    x-width/2,top,width,base-top+3);
  badge(ctx,id,x+width*.153,top+(base-top)*.397,11);
  ctx.save();
  ctx.clip(new Path2D(`M0 0H200V${y-9} H${x+18} L${x+5} ${y} H${x-5} L${x-17} ${y-9} H0Z`));
  original();
  ctx.restore();
  return ctx.canvas;
}
// Source patterns have detached sleeves. The seam curves keep their alpha
// independent of wide skirts even where the bounding boxes intersect.
export const seams=[
  // Leave the maid apron bow on the torso, clear of both moving cuffs.
  [150,150,101,70],[123,125,125,125],[154,151,117,83],
  [144,170,112,61],[156,165,105,65],[150,156,110,71],
];

// The bottom of each garment is curved. Exclude the mannequin beneath it,
// including the space between the shoes, before sampling the texture.
export const hems=[
  "M0 578H145L193 594Q262 606 333 594L380 580H512",
  "M0 591H179Q255 617 334 591H512",
  "M0 550H146Q256 589 366 550H512",
  "M0 590H155L186 603Q208 614 235 605Q258 615 289 606Q310 612 338 604L365 595H512",
  "M0 593H150Q255 646 362 593H512",
  "M0 581H157L188 599L213 605L237 601L258 608L287 605L317 600L350 594H512",
];
export const hemLine=[600,608,570,610,620,606];
