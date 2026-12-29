import { material, patternSource, wrap } from "./rig/costume";
import type { Style } from "./outfit";
import { project } from "./officeTailoring";
import type { CharacterId } from "./officeModel";
import type { CharacterSourceAdapter, SpeedCharacterPack } from "./types";
import sheets from "./officeSheets.json";
import type { atPoint } from "./officeTrips";

// Frame origin, dimensions and the horizontal pivot measured from the left.
type Rect = [number, number, number, number, number];
type Position = ReturnType<typeof atPoint>;
export interface Sheet {
  actor?: CharacterId;
  pose: OfficePose;
  bitmap: ImageBitmap;
  frames: Rect[];
  mirror: number[];
}

type OfficePose = "office" | "office-front";
type FrameInfo = { frames?: number[][]; mirror?: number[]; version?: number };
export function hasOfficeSheets(id?: string): id is keyof typeof sheets {
  return !!id && Object.prototype.hasOwnProperty.call(sheets, id);
}

// Close-ups are rendered from the original portrait rigs at native resolution.
// A walking sheet is large enough for a full figure in the aisle, not a face at a desk.
export function deskPortrait(id: string | undefined, working: boolean) {
  return hasOfficeSheets(id)
    ? `./office-motion/${id}-${sheets[id].version}-desk-${working ? "focus" : "wait"}.webp`
    : undefined;
}

// Only the signed catalog's waiting pose is bundled. No pack discovery or
// writes to the user's library are necessary for this local adapter.
export function deskAsset(id: string, pose: string, ext: "rig" | "webp") {
  if (!hasOfficeSheets(id) || pose !== "wait") throw Error("Unknown desk pose");
  return `./office-rig/${id}-${sheets[id].version}.${ext}`;
}

export const deskAdapter: CharacterSourceAdapter = {
  async listPacks() {
    return [];
  },
  async loadRig(id, pose) {
    const response = await fetch(deskAsset(id, pose, "rig"));
    if (!response.ok || !response.body) throw Error("Missing desk rig");
    const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
    return new Response(stream).json();
  },
  async loadAtlas(id, pose) {
    const response = await fetch(deskAsset(id, pose, "webp"));
    if (!response.ok) throw Error("Missing desk texture");
    return response.arrayBuffer();
  },
};

// The bundled art is separate from the signed portrait library.
// Never substitute built-in artwork for a user's custom character directory.
export async function loadOfficeSheet(
  adapter: CharacterSourceAdapter,
  pack: SpeedCharacterPack | undefined,
  id: string,
  pose: OfficePose,
): Promise<Sheet> {
  const bundled = hasOfficeSheets(id) && pack?.origin !== "extra" ? sheets[id] : null;
  if (pack?.states.includes(pose)) {
    try {
      const [rig, bytes] = await Promise.all([
        adapter.loadRig(pack.id, pose),
        adapter.loadAtlas(pack.id, pose),
      ]);
      const key = pose === "office" ? "office" : "officeFront";
      const info = (rig as Record<string, FrameInfo>)?.[key];
      if (info?.version !== 1) throw Error("Unsupported office sheet");
      return await decodeSheet(info, new Blob([bytes], { type: "image/png" }),pose,bundled && hasOfficeSheets(id) ? id : undefined);
    } catch (error) {
      if (!bundled) throw error;
    }
  }
  if (!bundled) throw Error("No office sheet");
  const response = await fetch(`./office-motion/${id}-${bundled.version}-${pose}.webp`);
  if (!response.ok) throw Error("Missing bundled office sheet");
  return decodeSheet(bundled[pose], await response.blob(),pose, id as CharacterId);
}

async function decodeSheet(info: FrameInfo, image: Blob,pose:OfficePose,actor?:CharacterId): Promise<Sheet> {
  const mirror = info?.mirror ?? [];
  if (!Array.isArray(mirror) || !mirror.every((i) => Number.isInteger(i) && i >= 0 && i <= 3))
    throw Error("Invalid gait");
  const frames = info?.frames;
  if (!Array.isArray(frames) || frames.length !== 8) throw Error("Unsupported office sheet");
  const bitmap = await createImageBitmap(image);
  if (
    bitmap.width > 4096 ||
    bitmap.height > 4096 ||
    !frames.every(
      (r) =>
        Array.isArray(r) &&
        r.length === 5 &&
        r.every(Number.isSafeInteger) &&
        r[0] >= 0 &&
        r[1] >= 0 &&
        r[2] > 0 &&
        r[3] > 0 &&
        r[0] + r[2] <= bitmap.width &&
        r[1] + r[3] <= bitmap.height &&
        r[4] >= 0 &&
        r[4] <= r[2],
    )
  ) {
    bitmap.close();
    throw Error("Invalid office frame");
  }
  return { bitmap, actor, pose, frames: frames as Rect[], mirror };
}

export function chooseFrame(pos: Position, coffee: boolean, front?: Pick<Sheet, "mirror">) {
  if (pos.waiting) return coffee ? { mode: "coffee", index: 7, flip: false } : null;
  if (pos.seating > 0) {
    const progress = pos.seating;
    const index = progress < 0.21 ? 4 : progress < 0.48 ? 5 : progress < 0.78 ? 6 : 7;
    return { mode: "sit", index: front ? index : 6, flip: false };
  }
  const index = (Math.round((pos.phase * 2) / Math.PI) + 1) % 4;
  if (Math.abs(pos.facing) > 0.61) return { mode: "side", index, flip: pos.facing < 0 };
  if (pos.vertical < 0) return { mode: "back", index: 4 + (index % 2), flip: index >= 2 };
  return front ? { mode: "front", index, flip: front.mirror.includes(index) } : null;
}

// Cache only the selected style for each live sheet. The weak key lets the
// browser release generated cels when a desk is recycled or a room closes.
const tailored = new WeakMap<Sheet,{style:Style; frames:Map<number,HTMLCanvasElement>}>();
function fittedFrame(sheet:Sheet,index:number,style:Style) {
  if(!style || !sheet.actor) return;
  let entry=tailored.get(sheet);
  if(entry?.style!==style) {
    entry={style,frames:new Map()};
    tailored.set(sheet,entry);
  }
  const hit=entry.frames.get(index);
  if(hit) return hit;
  const cloth=material(style);
  if(!cloth) return;
  const {bodice,skirt,u,holes}=project(sheet.actor,sheet.pose,index);
  const [x,y,w,h,pivot]=sheet.frames[index];
  const canvas=document.createElement("canvas");
  canvas.width=w; canvas.height=h;
  const ctx=canvas.getContext("2d",{willReadFrequently:true})!;
  const scale=h/180;
  if(bodice.length) wrap(ctx,cloth,bodice,0,.4,scale,pivot,...u);
  // The front apron, buttons and bow stop at the side seams. Turn the
  // lower folds of the same skirt around the back, underneath long hair.
  const back=sheet.pose==="office" && (index===4 || index===5);
  const start=back ? [0,.865,.68,.66][style] : .4;
  wrap(ctx,cloth,skirt,start,1,scale,pivot,...u);
  ctx.save();
  ctx.translate(pivot,0); ctx.scale(scale,scale);
  ctx.globalCompositeOperation="destination-out";
  for(const path of holes){
    ctx.beginPath();
    for(let i=0;i<path.length;i+=2)ctx.lineTo(path[i],path[i+1]);
    ctx.closePath();ctx.fill();
  }
  ctx.restore();
  const pattern=ctx.getImageData(0,0,w,h).data;
  ctx.clearRect(0,0,w,h);
  ctx.drawImage(sheet.bitmap,x,y,w,h,0,0,w,h);
  const frame=ctx.getImageData(0,0,w,h);
  const pixels=frame.data;
  // Retain the cel's exact alpha coverage, painted shadows and fine ink.
  // Soften only the inner seam at native resolution. A conventional blur
  // would leak fabric across fingers, cup rims and transparent edges.
  const step=Math.max(1,Math.round(scale));
  const dx=step*4,dy=dx*w;
  for(let i=0;i<pixels.length;i+=4) {
    if(!pixels[i+3]||!pattern[i+3]) continue;
    const light=(pixels[i]*.299+pixels[i+1]*.587+pixels[i+2]*.114)/255;
    const a=i+3;
    const inside=((pattern[a-dx]||0)+(pattern[a+dx]||0)+(pattern[a-dy]||0)+(pattern[a+dy]||0))/1020;
    const amount=pattern[a]/255*(.36+.64*inside)*(.49+.48*Math.min(1,light*4));
    const shade=.55+.59*light;
    for(let channel=i;channel<i+3;channel++)
      pixels[channel]+=amount*(pattern[channel]*shade-pixels[channel]);
  }
  ctx.putImageData(frame,0,0);
  entry.frames.set(index,canvas);
  return canvas;
}

export function paintFrame(
  canvas: HTMLCanvasElement,
  sheet: Sheet,
  pose: NonNullable<ReturnType<typeof chooseFrame>>,
  closeUp = false,
  style:Style=0,
) {
  const { index, flip, mode } = pose;
  const dressed=fittedFrame(sheet,index,style);
  if(style && sheet.actor && !dressed && !patternSource().complete) return;
  const key = [sheet.actor,sheet.pose,mode,index,flip,closeUp,dressed?style:0].join(":");
  if (canvas.dataset.frame === key) return;
  const [x, y, w, h, pivot] = sheet.frames[index];
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const scale = mode === "sit" || closeUp ? 1 : Math.min(1, (262 * (window.devicePixelRatio || 1)) / h);
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  ctx.imageSmoothingQuality = "high";
  if (flip) {
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
  }
  if(dressed) ctx.drawImage(dressed,0,0,canvas.width,canvas.height);
  else ctx.drawImage(sheet.bitmap, x, y, w, h, 0, 0, canvas.width, canvas.height);
  canvas.style.translate = (-(flip ? w - pivot : pivot) * 100) / w + "% 0";
  canvas.dataset.frame = key;
  canvas.dataset.mode = mode;
}
