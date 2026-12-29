import type { CompiledPart, CompiledRig } from "./rigModel";
import type { Style } from "../outfit";
import type { CharacterId } from "../officeModel";

// Frames in the transparent tailor sheet. Adjacent skirts flare into each
// other's bounding boxes, so use the negative space between them as a seam.
const designs = [
  null,
  { x: 227, half: 236, clip: "M0 171H421L430 363L404 501L438 746L451 843L489 1040L463 1115H0Z" },
  { x: 631, half: 207, clip: "M431 171H820L836 382L809 434L831 676L802 1099H495L455 855L428 724L439 500L424 435L431 371Z" },
  { x: 1036, half: 224, clip: "M863 171H1254V1114H807L809 921L846 677L809 448L835 381Z" },
] as const;
const top = 174, height = 940;
let source: HTMLImageElement | undefined;
export function patternSource() {
  if (!source) {
    source = new Image();
    source.src = "./office-motion/wardrobe.png";
  }
  return source;
}
const patterns = new Map<Style, HTMLCanvasElement>();

// Decode on demand once for all windows' actors in this webview. While the
// sheet loads, keep the entire original rig on screen.
function fabricPattern(style: Style) {
  const frame = designs[style];
  if (!frame) return;
  const cached = patterns.get(style);
  if (cached) return cached;
  const source = patternSource();
  if (!source.complete || !source.naturalWidth) return;
  const canvas = document.createElement("canvas");
  canvas.width = 2 * frame.half;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  ctx.translate(frame.half - frame.x, -top);
  ctx.clip(new Path2D(frame.clip));
  ctx.drawImage(source, 0, 0);
  patterns.set(style, canvas);
  return canvas;
}


// Row outlines of the bodice and skirt in the source sheet. Unwrap onto
// a rectangular material, not a second character-shaped plane. The original
// artwork supplies every silhouette, seam boundary, arm and depth ordering.
const cuts = [
  [],
  [[194,42],[225,58],[250,102],[358,122],[427,110],[505,82],[550,78],[633,122],[835,189],[1000,215],[1068,215]],
  [[186,42],[223,66],[248,144],[350,128],[455,106],[525,94],[662,157],[721,163],[810,166],[1078,126]],
  [[189,94],[245,136],[295,151],[429,117],[500,123],[660,178],[751,156],[771,151],[1055,205]],
];
// Normalised height at the waist. The longer hoodie keeps its ribbed band.
const beltLine=[0,536,515,555];
const textures = new Map<Style, HTMLCanvasElement>();
export function material(style:Style) {
  const cached=textures.get(style);
  if(cached) return cached;
  const cloth=fabricPattern(style);
  if(!cloth) return;
  const frame=cuts[style];
  const canvas=document.createElement("canvas");
  canvas.width=320; canvas.height=640;
  const ctx=canvas.getContext("2d")!;
  let index=1;
  for(let row=0;row<canvas.height;row++){
    const v=row/canvas.height;
    const y=v<.4 ? frame[0][0]+(beltLine[style]-frame[0][0])*v/.4
      : beltLine[style]+(frame[frame.length-1][0]-beltLine[style])*(v-.4)/.6;
    while(index<frame.length-1 && y>frame[index][0]) index++;
    const [ya,a]=frame[index-1], [yb,b]=frame[index];
    const half=a+(b-a)*(y-ya)/(yb-ya);
    ctx.drawImage(cloth,cloth.width/2-half,y-top,half*2,1,0,row,canvas.width,1);
  }
  textures.set(style,canvas);
  return canvas;
}

const clamp=(t:number)=>Math.max(0,Math.min(1,t));
const pair=(p:unknown):p is number[]=>Array.isArray(p)&&p.length>=2&&p.slice(0,2).every(Number.isFinite);

// Use bind-space coordinates of the actual cloth vertices. Their original
// triangle indices, LBS weights, alpha and animation drivers stay unchanged.
export function garmentUV(rig:CompiledRig,part:CompiledPart) {
  if (!/^(topwear|bottomwear|neckwear)$/.test(part.name)) return;
  const {neck,waist,hem,arms}=rig.landmarks;
  const joints=arms as {left?:{shoulder?:number[]};right?:{shoulder?:number[]}}|undefined;
  const left=joints?.left?.shoulder, right=joints?.right?.shoulder;
  if(!pair(neck)||!pair(waist)||!pair(left)||!pair(right)||!Number.isFinite(hem))return;
  const collar=neck[1]-6, belt=Math.max(collar+105,waist[1]);
  const span=Math.max(125,Math.min(218,Math.abs(right[0]-left[0])));
  const length=Math.max(160,Number(hem)-belt);
  const uv=new Float32Array(part.vertices.length);
  // Ease into the outer folds instead of clamping a whole group of vertices
  // to one texel when a cape or a flared skirt exceeds the shoulder span.
  for(let i=0;i<uv.length;i+=2){
    const x=part.vertices[i], y=part.vertices[i+1];
    const f=clamp((y-collar)/(belt-collar)), h=clamp((y-belt)/length);
    const middle=neck[0]+(waist[0]-neck[0])*f;
    const width=span*(.94+.26*Math.sin(f*Math.PI)-.09*f+2.68*h);
    const side=(x-middle)/width;
    const magnitude=Math.abs(side);
    const wrap=magnitude<.32?magnitude:.32+.18*Math.tanh((magnitude-.32)/.18);
    uv[i]=.5+Math.sign(side)*wrap;
    uv[i+1]=.4*f+.6*h;
  }
  return uv;
}

// Material coordinates are interpolated between measured seams, with the
// edge of the garment following the underlying drawing instead of a rectangle.
// Each row is [height, left seam, right seam] in the cell's reference space.
export type Row = [number,number,number];
export type Panel = Row[];
export function wrap(ctx:CanvasRenderingContext2D,image:HTMLCanvasElement,rows:Panel,
  from:number,to:number,scale:number,origin=0,u0=0,u1=1) {
  const start=rows[0][0],end=rows[rows.length-1][0];
  let j=1;
  for(let line=Math.round(start*scale);line<Math.round(end*scale);line++){
    const y=(line+.5)/scale;
    while(j<rows.length-1 && y>rows[j][0])j++;
    const [a,l,r]=rows[j-1],[b,left,right]=rows[j], f=clamp((y-a)/(b-a));
    const x=(l+(left-l)*f)*scale+origin;
    const width=(r+(right-r)*f)*scale+origin-x;
    if(width<.2)continue;
    const v=from+(to-from)*clamp((y-start)/(end-start));
    ctx.drawImage(image,u0*image.width,v*(image.height-1),(u1-u0)*image.width,1,x,line,width,1);
  }
}

// Contours measured on each typing cel at 200px. The lower seam turns
// inwards around both forearms. The open top preserves the chin and locks.
export const fittings:Record<CharacterId,Panel>={
  claude:[[71,98,115],[84,90,118],[111,83,129],[129,85,128],[152,82,126],[166,96,115],[176,98,111]],
  deepseek:[[87,105,118],[96,98,123],[117,85,137],[134,86,136],[150,95,128],[160,87,136],[173,101,116]],
  gemini:[[77,102,115],[92,94,121],[110,84,132],[127,88,128],[147,83,131],[157,93,122],[172,100,111]],
  glm:[[75,100,115],[85,95,123],[109,93,123],[126,91,125],[148,91,125],[160,96,120],[174,101,112]],
  gpt:[[83,97,112],[96,98,111],[110,82,128],[122,79,133],[143,85,126],[157,88,122],[166,97,112],[177,99,110]],
  grok:[[83,99,113],[97,91,119],[116,78,131],[134,83,126],[151,81,127],[162,95,115],[175,99,109]],
  hunyuan:[[70,97,111],[83,89,117],[97,90,119],[129,92,121],[154,88,121],[165,94,114],[179,99,110]],
  jev:[[79,100,112],[89,96,117],[111,98,117],[125,98,117],[138,90,125],[158,87,126],[168,98,114],[176,100,111]],
  kimi:[[79,92,110],[93,84,117],[115,80,129],[128,85,125],[150,87,122],[160,91,116],[175,100,107]],
  llama:[[86,101,117],[101,92,122],[121,89,126],[144,89,127],[160,92,121],[165,97,119],[178,101,114]],
  minimax:[[96,98,116],[105,88,126],[127,76,134],[144,78,134],[160,81,132],[166,95,117],[178,99,113]],
  mistral:[[91,106,121],[108,89,134],[127,87,141],[142,95,133],[159,94,129],[169,105,118],[177,110,117]],
  perplexity:[[68,98,114],[86,95,118],[103,90,126],[120,95,123],[137,102,118],[151,95,118],[164,97,117],[176,102,112]],
  qwen:[[86,107,122],[101,94,126],[120,89,128],[142,96,128],[159,95,128],[168,105,120],[179,108,114]],
  rwkv:[[93,98,109],[103,89,117],[120,82,127],[137,79,131],[151,84,125],[167,80,128],[177,97,111]],
  seed:[[80,99,115],[95,85,125],[119,75,136],[134,76,135],[148,83,128],[158,81,128],[172,101,111]],
  wenxin:[[86,100,112],[100,93,120],[125,86,127],[144,87,128],[157,91,123],[167,91,120],[177,101,110]],
};
export function seatedPattern(image:HTMLCanvasElement, id:CharacterId) {
  const canvas=document.createElement("canvas");
  canvas.width=canvas.height=627;
  const ctx=canvas.getContext("2d")!;
  const rows=fittings[id];
  wrap(ctx,image,rows,0,.51,627/200);
  return canvas;
}
