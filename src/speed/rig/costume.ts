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
export function fabricPattern(style: Style) {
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

// Centre neckline, collar height, distance across shoulders and wrist line,
// in the original 627px typing cel. Each seated illustration has a different
// head tilt. Reuse its exact weighted triangles including breathing and lean.
export const fittings: Record<CharacterId, [number,number,number,number]> = {
  claude:[320,218,265,499], deepseek:[341,262,264,493], gemini:[328,244,255,484],
  glm:[332,225,268,488], gpt:[329,253,266,504], grok:[321,256,267,493],
  hunyuan:[324,212,270,498], jev:[329,222,249,494], kimi:[307,241,262,487],
  llama:[333,257,270,501], minimax:[322,268,255,495], mistral:[349,260,252,499],
  perplexity:[326,216,257,498], qwen:[349,256,259,504], rwkv:[321,265,261,498],
  seed:[317,234,275,498], wenxin:[325,254,259,501],
};
export function seatedPattern(image:HTMLCanvasElement, id:CharacterId) {
  const [x,y,width,wrist] = fittings[id];
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 627;
  const ctx = canvas.getContext("2d")!;
  const h = wrist-y;
  // Narrow at the elbows and leave the fingers, cuffs and keyboard exposed.
  ctx.translate(x,y);
  ctx.scale(width/260,h/250);
  ctx.beginPath();
  ctx.moveTo(-138,0); ctx.lineTo(138,0);
  ctx.lineTo(135,113); ctx.quadraticCurveTo(78,125,64,219);
  ctx.lineTo(34,241); ctx.lineTo(19,292); ctx.lineTo(-19,292);
  ctx.lineTo(-34,241); ctx.lineTo(-64,219);
  ctx.quadraticCurveTo(-78,125,-135,113); ctx.closePath(); ctx.clip();
  ctx.drawImage(image,-149,-3,298,592);
  return canvas;
}

export const CLOTHING = "office-costume";
const clamp = (v:number) => Math.max(0, Math.min(1,v));
const pair = (point:unknown):point is number[] => Array.isArray(point) && point.length >= 2 && point.slice(0,2).every(Number.isFinite);

// Build the garment in the same bind space as the actor. Its mesh uses the
// actor's chest, lower body and skirt bones; facial and arm animation stays
// entirely with the original parts. Never change the source rig on disk.
export function dressMesh(rig:CompiledRig, id:string): CompiledPart | undefined {
  const {neck,waist,hem,chin,arms} = rig.landmarks;
  const joints=arms as {left?:{shoulder?:number[]};right?:{shoulder?:number[]}}|undefined;
  const left=joints?.left?.shoulder, right=joints?.right?.shoulder;
  if (!pair(neck)||!pair(waist)||!pair(left)||!pair(right)||typeof hem!=="number"||!Number.isFinite(hem)) return;
  const indices = ["chest","lower","skirt","skirtHem"].map(name=>rig.bones.findIndex(b=>b.name===name));
  if (indices.some(i=>i<0)) return;
  const collar = typeof chin==="number" ? Math.max(chin-3,neck[1]-16) : neck[1]-10;
  const span = Math.max(135,Math.min(205,Math.abs(right[0]-left[0])));
  const belt = Math.max(collar+112,waist[1]);
  const ankle = id!=="deepseek" && rig.parts.some(p=>p.name==="legwear");
  const bottom = id==="wenxin" ? belt+275 : ankle
    ? Math.max(belt+264,Math.min(hem,belt+span*2.65)) : Math.max(hem,belt+280);
  const vertices:number[]=[], uv:number[]=[], bones:number[]=[], weights:number[]=[], triangles:number[]=[];
  const rows=36, cols=12;
  for(let row=0;row<=rows;row++) {
    const t=row/rows, upper=clamp(t/.39), lower=clamp((t-.39)/.61);
    const x=neck[0]+(waist[0]-neck[0])*upper;
    const y=collar+(belt-collar)*upper+(bottom-belt)*lower;
    const radius=span*(.84+.08*upper+.26*lower);
    const hip=clamp((t-.25)/.22), skirt=clamp((t-.39)/.22), hemWeight=clamp((t-.62)/.38);
    for(let col=0;col<=cols;col++) {
      const u=col/cols;
      vertices.push(x+radius*(2*u-1),y);
      uv.push(u,t);
      bones.push(...indices);
      weights.push(1-hip,hip-skirt,skirt-hemWeight,hemWeight);
      if(row && col) {
        const i=row*(cols+1)+col;
        triangles.push(i-cols-2,i-cols-1,i,i-cols-2,i,i-1);
      }
    }
  }
  return {
    name:CLOTHING,tag:CLOTHING,order:0,vertexCount:vertices.length/2,opacity:[],influences:4,
    vertices:Float64Array.from(vertices),uv:Float32Array.from(uv),triangles:Uint32Array.from(triangles),
    bones:Uint16Array.from(bones),weights:Float32Array.from(weights),
  };
}
